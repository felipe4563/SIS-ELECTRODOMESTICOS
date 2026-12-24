#!/usr/bin/env node
// Verificación del endpoint de series de una línea de transferencia.
//
//   node backend/scripts/verificar-series-transferencia.js
//
// El repo no tiene framework de pruebas de integración, así que ésta es la
// única cobertura de la validación de elegibilidad, que es el riesgo principal
// del diseño. Por eso se commitea: tiene que quedar re-ejecutable.
//
// Sin dependencias nuevas: fetch de Node contra la API local.
//
// ESTE SCRIPT ESCRIBE EN LA BASE Y NO ES REVERSIBLE DEL TODO: crea, emite,
// despacha y recibe transferencias reales (mueve stock y escribe kardex), y
// borra filas de compra_detalle_series. NO APUNTARLO A PRODUCCIÓN. Por eso
// exige VERIFICAR_SERIES_OK=si y comprueba que la base y la API sean locales
// antes de escribir nada; no alcanza con un comentario de advertencia.
//
//   VERIFICAR_SERIES_OK=si CONTRASENA=... node backend/scripts/verificar-series-transferencia.js
//
// Variables de entorno:
//   VERIFICAR_SERIES_OK  obligatoria, 'si' — confirma que es una base de prueba
//   CONTRASENA           obligatoria — sin valor por defecto, a propósito:
//                        una credencial real no se commitea
//   USUARIO              por defecto admin@megaelectra.com
//   API                  por defecto http://localhost:3050 (tiene que ser local)
//   PRODUCTO, ORIGEN, DESTINO, AJENO
// AJENO es un depósito que tiene al menos una serie libre del mismo producto,
// para probar que no se puede enganchar una serie de otro depósito.
//
// Qué deja atrás: anula las transferencias que crea, así que el stock vuelve a
// su lugar. No hace recepciones parciales justamente para no mover stock de
// forma permanente.

const API        = process.env.API        || 'http://localhost:3050';
const USUARIO    = process.env.USUARIO    || 'admin@megaelectra.com';
const CONTRASENA = process.env.CONTRASENA || '';
const PRODUCTO   = Number(process.env.PRODUCTO || 60);
const ORIGEN     = Number(process.env.ORIGEN   || 4);
const DESTINO    = Number(process.env.DESTINO  || 10);
const AJENO      = Number(process.env.AJENO    || 6);

// Para comprobar en qué estado y en qué depósito quedó cada serie, y para
// borrar al final las que el script crea: la API no expone ni una cosa ni la
// otra. El .env se carga por ruta absoluta para poder correr el script desde
// cualquier directorio, no sólo desde backend/.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const db = require('../config/db');

let token = '';
let fallos = 0;
let pasados = 0;
const creadas = [];
// Prefijo único por corrida, para no chocar con el UNIQUE (producto, numero)
// y para poder borrar después exactamente lo que creó esta corrida.
const PREFIJO = `VERIF-${Date.now()}`;

async function estadoDeSeries(ids) {
  const limpios = ids.filter(Boolean);
  if (!limpios.length) return {};
  const [filas] = await db.promise().query(
    `SELECT id_serie, estado, id_deposito_actual FROM compra_detalle_series WHERE id_serie IN (?)`,
    [limpios]
  );
  return Object.fromEntries(filas.map(f => [f.id_serie, `${f.estado}@${f.id_deposito_actual}`]));
}

// Borra las series de prueba de ESTA corrida y las que haya dejado cualquier
// corrida anterior que se haya cortado antes de limpiar: así el script se
// repara solo en vez de ir acumulando basura.
// Acotado a lo que este script puede haber creado: el producto de prueba,
// origen MANUAL y sin compra detrás. Un 'DELETE ... LIKE VERIF-%' a secas
// borraría cualquier fila con ese prefijo, de cualquier producto y cualquier
// origen, sin forma de recuperarla.
async function borrarSeriesDeLaCorrida() {
  const [r] = await db.promise().query(
    `DELETE FROM compra_detalle_series
      WHERE numero_serie LIKE 'VERIF-%'
        AND id_producto = ? AND origen = 'MANUAL' AND id_detalle IS NULL
        AND id_venta_detalle IS NULL`,
    [PRODUCTO]
  );
  if (r.affectedRows) console.log(`  (borradas ${r.affectedRows} series de prueba)`);
  void PREFIJO;
}

// Candado contra producción. Corre ANTES de la primera escritura: el script
// crea documentos que no se pueden borrar y mueve stock de verdad.
// La limpieza del .finally() también escribe, así que no puede correr si el
// candado no pasó: si el .env apunta a producción, ni el DELETE de limpieza
// tiene que llegar a ejecutarse.
let baseVerificada = false;

async function exigirBaseDePrueba() {
  if (process.env.VERIFICAR_SERIES_OK !== 'si') {
    abortar('falta VERIFICAR_SERIES_OK=si. Este script escribe en la base (crea transferencias, mueve stock, borra series) y no es del todo reversible.');
  }
  if (!CONTRASENA) {
    abortar('falta CONTRASENA. No tiene valor por defecto a propósito: una credencial real no se commitea.');
  }
  if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(API)) {
    abortar(`API apunta a ${API}, que no es local. Este script no se corre contra un servidor remoto.`);
  }
  const [[{ base }]] = await db.promise().query('SELECT DATABASE() AS base');
  const PROHIBIDAS = ['megaelectra'];
  if (PROHIBIDAS.includes(String(base).toLowerCase())) {
    abortar(`la conexión apunta a la base "${base}", que es la de producción. Revisá backend/.env.`);
  }
  baseVerificada = true;
  console.log(`Base: ${base} · API: ${API}`);
}

async function api(metodo, ruta, cuerpo) {
  const r = await fetch(`${API}${ruta}`, {
    method: metodo,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(cuerpo ? { body: JSON.stringify(cuerpo) } : {}),
  });
  let json = null;
  try { json = await r.json(); } catch { /* sin cuerpo */ }
  return { status: r.status, json };
}

function comprobar(nombre, esperado, obtenido, detalle) {
  if (esperado === obtenido) {
    pasados++;
    console.log(`  ok   ${nombre} → ${obtenido}`);
  } else {
    fallos++;
    console.log(`  FALLA ${nombre} → esperaba ${esperado}, obtuvo ${obtenido}${detalle ? ' · ' + JSON.stringify(detalle) : ''}`);
  }
}

// Lanza en vez de process.exit: salir acá se saltearía el .finally() que anula
// las transferencias y borra las series, y dejaría stock descontado y una
// transferencia EN_TRANSITO colgada.
function abortar(mensaje) {
  throw new Error(`No se puede verificar: ${mensaje}`);
}

async function seriesLibres(idDeposito) {
  const { status, json } = await api('GET', `/api/productos/${PRODUCTO}/series/${idDeposito}`);
  if (status !== 200) abortar(`no se pudieron listar las series del producto ${PRODUCTO} en el depósito ${idDeposito} (HTTP ${status})`);
  return json.series ?? [];
}

async function crearTransferencia(cantidad, series = [], origen = ORIGEN, destino = DESTINO) {
  const { status, json } = await api('POST', '/api/inventario/transferencias', {
    id_deposito_origen: origen,
    id_deposito_destino: destino,
    observaciones: 'verificación automática de series',
    items: [{ id_producto: PRODUCTO, id_deposito_origen: origen, cantidad, series }],
  });
  if (status !== 201 && status !== 200) abortar(`no se pudo crear la transferencia de prueba (HTTP ${status}) ${JSON.stringify(json)}`);
  const id = json.id_transferencia ?? json.id;
  creadas.push(id);
  return id;
}

async function detalleDe(id) {
  const { status, json } = await api('GET', `/api/inventario/transferencias/${id}`);
  if (status !== 200) abortar(`no se pudo leer la transferencia ${id} (HTTP ${status})`);
  const t = json.transferencia ?? json;
  return { estado: t.estado, linea: (t.detalle ?? [])[0] };
}

// `anular` sólo acepta SOLICITADA, EN_TRANSITO o PARCIAL: un BORRADOR hay que
// emitirlo antes, si no queda colgado como borrador para siempre (no existe
// endpoint para borrar una transferencia).
async function anularDelTodo(id) {
  const { estado } = await detalleDe(id);
  if (estado === 'ANULADA') return;
  if (estado === 'BORRADOR') await api('POST', `/api/inventario/transferencias/${id}/emitir`);
  await api('POST', `/api/inventario/transferencias/${id}/anular`, { motivo: 'fin de la verificación' });
}

async function limpiar() {
  for (const id of creadas) {
    await anularDelTodo(id).catch(() => {});
  }
  // Anular no desengancha las series que ya estaban enganchadas a la línea:
  // quedarían apuntando a una transferencia anulada y el modal de una
  // transferencia emitida (que pide sin_enganche=1) dejaría de ofrecerlas,
  // así que la corrida iría escondiendo series buenas una tras otra.
  if (creadas.length) {
    const [r] = await db.promise().query(
      `UPDATE compra_detalle_series cds
         JOIN transferencia_detalle td ON td.id_detalle = cds.id_transferencia_detalle
        SET cds.id_transferencia_detalle = NULL
        WHERE td.id_transferencia IN (?) AND cds.estado = 'EN_STOCK'`,
      [creadas]
    );
    if (r.affectedRows) console.log(`  (desenganchadas ${r.affectedRows} series de las transferencias de prueba)`);
  }
}

async function main() {
  await exigirBaseDePrueba();
  const login = await api('POST', '/api/auth/login', { identificador: USUARIO, contrasena: CONTRASENA });
  if (login.status !== 200) abortar(`login rechazado (HTTP ${login.status})`);
  token = login.json.token;

  const libresOrigen = await seriesLibres(ORIGEN);
  const libresAjeno  = await seriesLibres(AJENO);
  if (libresOrigen.length < 5) abortar(`hacen falta al menos 5 series libres del producto ${PRODUCTO} en el depósito ${ORIGEN}, hay ${libresOrigen.length}`);
  if (libresAjeno.length < 1)  abortar(`hace falta al menos 1 serie libre del producto ${PRODUCTO} en el depósito ${AJENO}, hay ${libresAjeno.length}`);

  console.log(`\nProducto ${PRODUCTO} · origen ${ORIGEN} · destino ${DESTINO} · ajeno ${AJENO}`);

  // Escenario: 5 unidades, emitida y despachada 2. Queda EN_TRANSITO con
  // cantidad_recibida = 0, que es lo que exige el caso de DESTINO → 400.
  // (A propósito NO se hace recepción parcial: PARCIAL implica recibida > 0 y
  // volvería imposible ese caso, además de mover stock de forma permanente.)
  // Son 5 y no 3 porque el cupo se mide por ubicación: con 5 pedidas y 2
  // despachadas quedan 3 unidades en el origen y 2 en tránsito, suficiente para
  // probar el llenado de cada lado por separado.
  const idT = await crearTransferencia(5);
  await api('POST', `/api/inventario/transferencias/${idT}/emitir`);
  const { linea } = await detalleDe(idT);
  await api('POST', `/api/inventario/transferencias/${idT}/enviar`, {
    items: [{ id_detalle: linea.id_detalle, cantidad_a_enviar: 2, series: [] }],
  });
  const tras = await detalleDe(idT);
  if (tras.estado !== 'EN_TRANSITO') abortar(`se esperaba EN_TRANSITO tras despachar 2 de 3, quedó ${tras.estado}`);
  const idDetalle = tras.linea.id_detalle;
  const ruta = `/api/inventario/transferencias/${idT}/detalle/${idDetalle}/series`;

  console.log('\nElegir una serie existente:');

  const r1 = await api('POST', ruta, { id_serie: libresOrigen[0].id_serie, ubicacion: 'ORIGEN' });
  comprobar('serie EN_STOCK del origen con ubicacion ORIGEN', 201, r1.status, r1.json);

  const r2 = await api('POST', ruta, { id_serie: libresAjeno[0].id_serie, ubicacion: 'ORIGEN' });
  comprobar('serie que está en otro depósito', 409, r2.status, r2.json);

  // Otra transferencia en BORRADOR se reserva una serie del origen.
  const idOtra = await crearTransferencia(1, [libresOrigen[1].id_serie]);
  const r3 = await api('POST', ruta, { id_serie: libresOrigen[1].id_serie, ubicacion: 'ORIGEN' });
  comprobar('serie reservada por otra transferencia activa', 409, r3.status, r3.json);

  const r4 = await api('POST', ruta, { id_serie: libresOrigen[2].id_serie, ubicacion: 'DESTINO' });
  comprobar('ubicacion DESTINO con cantidad_recibida = 0', 400, r4.status, r4.json);

  const r5 = await api('POST', ruta, { id_serie: libresOrigen[2].id_serie, ubicacion: 'TRANSITO' });
  comprobar('ubicacion TRANSITO eligiendo una serie existente', 400, r5.status, r5.json);

  console.log('\nEscribir una serie nueva:');

  const r8 = await api('POST', ruta, { numero_serie: `${PREFIJO}-A`, ubicacion: 'ORIGEN' });
  comprobar('serie escrita con ubicacion ORIGEN', 201, r8.status, r8.json);

  const r9 = await api('POST', ruta, { numero_serie: `${PREFIJO}-A`, ubicacion: 'ORIGEN' });
  comprobar('numero_serie repetido para el mismo producto', 409, r9.status, r9.json);

  const r10 = await api('POST', ruta, { numero_serie: `${PREFIJO}-B`, id_serie: libresOrigen[4].id_serie, ubicacion: 'ORIGEN' });
  comprobar('numero_serie e id_serie a la vez', 400, r10.status, r10.json);

  const r11 = await api('POST', ruta, { numero_serie: '   ', ubicacion: 'ORIGEN' });
  comprobar('numero_serie en blanco', 400, r11.status, r11.json);

  console.log('\nCupo por ubicación:');

  // En tránsito viajan 2 unidades (despachadas 2, recibidas 0), aunque la línea
  // pida 5. La tercera serie en TRANSITO tiene que rebotar: si entrara, al
  // recibirse la transferencia quedaría EN_TRANSITO para siempre, sin pantalla
  // que la desarme (recibir y anular rechazan una RECIBIDA).
  const t1 = await api('POST', ruta, { numero_serie: `${PREFIJO}-T1`, ubicacion: 'TRANSITO' });
  comprobar('1a serie en TRANSITO (viajan 2)', 201, t1.status, t1.json);
  const t2 = await api('POST', ruta, { numero_serie: `${PREFIJO}-T2`, ubicacion: 'TRANSITO' });
  comprobar('2a serie en TRANSITO (viajan 2)', 201, t2.status, t2.json);
  const t3 = await api('POST', ruta, { numero_serie: `${PREFIJO}-T3`, ubicacion: 'TRANSITO' });
  comprobar('3a serie en TRANSITO con solo 2 unidades viajando', 400, t3.status, t3.json);

  // Llenar el origen: quedan 3 unidades ahí y ya hay 2 series (una elegida y
  // una escrita), así que entra una más y la siguiente rebota.
  await api('POST', ruta, { id_serie: libresOrigen[2].id_serie, ubicacion: 'ORIGEN' });
  const r6 = await api('POST', ruta, { id_serie: libresOrigen[3].id_serie, ubicacion: 'ORIGEN' });
  comprobar('una serie de más para las unidades que hay en el origen', 400, r6.status, r6.json);

  const idAnulada = await crearTransferencia(1);
  const { linea: lineaAnulada } = await detalleDe(idAnulada);
  await anularDelTodo(idAnulada);
  const { estado: estadoAnulada } = await detalleDe(idAnulada);
  if (estadoAnulada !== 'ANULADA') abortar(`no se pudo dejar la transferencia en ANULADA, quedó ${estadoAnulada}`);
  const r7 = await api('POST', `/api/inventario/transferencias/${idAnulada}/detalle/${lineaAnulada.id_detalle}/series`,
    { id_serie: libresOrigen[4].id_serie, ubicacion: 'ORIGEN' });
  comprobar('transferencia ANULADA', 400, r7.status, r7.json);

  console.log('\nQuitar una serie mal cargada:');

  // El caso que esto resuelve: se tipeó mal el número. Sin un borrado, el
  // número queda ocupando cupo y bloqueando el correcto por el UNIQUE.
  // `${PREFIJO}-A` es la serie escrita a mano más arriba (r8).
  // La rama de transferencia ANULADA no se cubre acá: haría falta una serie ya
  // enganchada a una línea de una transferencia que después se anula, y anular
  // no deja series enganchadas en este flujo.
  const idEscritaA = r8.json?.id_serie;
  const q1 = await api('DELETE', `${ruta}/${idEscritaA}`);
  comprobar('quitar una serie escrita a mano', 200, q1.status, q1.json);

  const q2 = await api('POST', ruta, { numero_serie: `${PREFIJO}-A`, ubicacion: 'ORIGEN' });
  comprobar('volver a escribir el mismo número después de quitarlo', 201, q2.status, q2.json);

  const q3 = await api('DELETE', `${ruta}/${idEscritaA}`);
  comprobar('quitar una serie que ya no está en la línea', 404, q3.status, q3.json);

  const q4 = await api('DELETE',
    `/api/inventario/transferencias/${idAnulada}/detalle/${lineaAnulada.id_detalle}/series/${q2.json?.id_serie}`);
  comprobar('quitar desde una línea que no es la de esa serie', 404, q4.status, q4.json);

  void idOtra;

  console.log('\nEscribir un número en una transferencia en BORRADOR:');

  // El caso que trajo el usuario: una transferencia recién armada, con un
  // producto que todavía no tiene ninguna serie cargada en ningún depósito.
  // En borrador la unidad sólo puede estar en el origen y el cupo es todo lo
  // pedido, así que entran las 2.
  const idB = await crearTransferencia(2);
  const { estado: estadoB, linea: lineaB } = await detalleDe(idB);
  comprobar('la transferencia nueva arranca en BORRADOR', 'BORRADOR', estadoB);
  const rutaB = `/api/inventario/transferencias/${idB}/detalle/${lineaB.id_detalle}/series`;

  const b1 = await api('POST', rutaB, { numero_serie: `${PREFIJO}-B1`, ubicacion: 'ORIGEN' });
  comprobar('escribir un número en BORRADOR', 201, b1.status, b1.json);

  const b2 = await api('POST', rutaB, { numero_serie: `${PREFIJO}-B2`, ubicacion: 'TRANSITO' });
  comprobar('en BORRADOR no hay ubicación TRANSITO', 400, b2.status, b2.json);

  // La pantalla necesita saber cuáles se escribieron a mano: son las únicas
  // que Quitar puede borrar, y por eso son las únicas que ofrece quitar.
  const { linea: lineaBTras } = await detalleDe(idB);
  const escrita = (lineaBTras.series ?? []).find(s => s.id_serie === b1.json?.id_serie);
  comprobar('la serie escrita viene marcada como escrita_a_mano', true, escrita?.escrita_a_mano, lineaBTras.series);

  const b3 = await api('DELETE', `${rutaB}/${b1.json?.id_serie}`);
  comprobar('quitar en BORRADOR una serie escrita a mano', 200, b3.status, b3.json);

  console.log('\nDónde queda cada serie escrita:');

  // Escenario 2: 2 unidades, despachadas las 2 y recibida 1 → PARCIAL, que es
  // el único estado donde TRANSITO y DESTINO conviven.
  const idP = await crearTransferencia(2);
  await api('POST', `/api/inventario/transferencias/${idP}/emitir`);
  const { linea: lineaP } = await detalleDe(idP);
  await api('POST', `/api/inventario/transferencias/${idP}/enviar`, {
    items: [{ id_detalle: lineaP.id_detalle, cantidad_a_enviar: 2, series: [] }],
  });
  await api('POST', `/api/inventario/transferencias/${idP}/recibir`, {
    items: [{ id_detalle: lineaP.id_detalle, cantidad_a_recibir: 1, series: [] }],
  });
  const parcial = await detalleDe(idP);
  if (parcial.estado !== 'PARCIAL') abortar(`se esperaba PARCIAL, quedó ${parcial.estado}`);
  const rutaP = `/api/inventario/transferencias/${idP}/detalle/${parcial.linea.id_detalle}/series`;

  const r12 = await api('POST', rutaP, { numero_serie: `${PREFIJO}-T`, ubicacion: 'TRANSITO' });
  comprobar('serie escrita con ubicacion TRANSITO', 201, r12.status, r12.json);

  const r13 = await api('POST', rutaP, { numero_serie: `${PREFIJO}-D`, ubicacion: 'DESTINO' });
  comprobar('serie escrita con ubicacion DESTINO', 201, r13.status, r13.json);

  // Dónde quedó cada una, que es la mitad de lo que hay que probar.
  // q2, no r8: r8 es la que se borró probando el DELETE más arriba.
  const ubic = await estadoDeSeries([q2.json?.id_serie, r12.json?.id_serie, r13.json?.id_serie]);
  comprobar('la escrita en ORIGEN queda EN_STOCK en el origen', `EN_STOCK@${ORIGEN}`, ubic[q2.json?.id_serie]);
  comprobar('la escrita en TRANSITO queda EN_TRANSITO con el depósito de origen', `EN_TRANSITO@${ORIGEN}`, ubic[r12.json?.id_serie]);
  comprobar('la escrita en DESTINO queda EN_STOCK en el destino', `EN_STOCK@${DESTINO}`, ubic[r13.json?.id_serie]);

  // Devolver al origen la unidad que quedó recibida en el destino, para que el
  // script no vaya drenando el depósito una corrida tras otra.
  const idVuelta = await crearTransferencia(1, [], DESTINO, ORIGEN);
  await api('POST', `/api/inventario/transferencias/${idVuelta}/emitir`);
  const { linea: lineaV } = await detalleDe(idVuelta);
  await api('POST', `/api/inventario/transferencias/${idVuelta}/enviar`, {
    items: [{ id_detalle: lineaV.id_detalle, cantidad_a_enviar: 1, series: [] }],
  });
  await api('POST', `/api/inventario/transferencias/${idVuelta}/recibir`, {
    items: [{ id_detalle: lineaV.id_detalle, cantidad_a_recibir: 1, series: [] }],
  });
  const vuelta = await detalleDe(idVuelta);
  if (vuelta.estado !== 'RECIBIDA') console.log(`  aviso: la transferencia de vuelta quedó en ${vuelta.estado}, revisá el stock a mano`);
}

main()
  .catch(err => { console.error('\nError inesperado:', err.message); fallos++; })
  .finally(async () => {
    if (baseVerificada) {
      await limpiar();
      await borrarSeriesDeLaCorrida().catch(e => console.log('  aviso: no se pudieron borrar las series de prueba:', e.message));
    }
    console.log(`\n${pasados} ok, ${fallos} fallas\n`);
    process.exit(fallos > 0 ? 1 : 0);
  });

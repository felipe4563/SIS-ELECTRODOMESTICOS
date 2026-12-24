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
// Variables de entorno (todas con valor por defecto para la base local):
//   API, USUARIO, CONTRASENA, PRODUCTO, ORIGEN, DESTINO, AJENO
// AJENO es un depósito que tiene al menos una serie libre del mismo producto,
// para probar que no se puede enganchar una serie de otro depósito.
//
// Qué deja atrás: anula las transferencias que crea, así que el stock vuelve a
// su lugar. No hace recepciones parciales justamente para no mover stock de
// forma permanente. Pensado para la base de desarrollo, no para producción.

const API        = process.env.API        || 'http://localhost:3050';
const USUARIO    = process.env.USUARIO    || 'admin@megaelectra.com';
const CONTRASENA = process.env.CONTRASENA || 'David1967';
const PRODUCTO   = Number(process.env.PRODUCTO || 60);
const ORIGEN     = Number(process.env.ORIGEN   || 4);
const DESTINO    = Number(process.env.DESTINO  || 10);
const AJENO      = Number(process.env.AJENO    || 6);

let token = '';
let fallos = 0;
let pasados = 0;
const creadas = [];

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

function abortar(mensaje) {
  console.error(`\nNo se puede verificar: ${mensaje}`);
  process.exit(2);
}

async function seriesLibres(idDeposito) {
  const { status, json } = await api('GET', `/api/productos/${PRODUCTO}/series/${idDeposito}`);
  if (status !== 200) abortar(`no se pudieron listar las series del producto ${PRODUCTO} en el depósito ${idDeposito} (HTTP ${status})`);
  return json.series ?? [];
}

async function crearTransferencia(cantidad, series = []) {
  const { status, json } = await api('POST', '/api/inventario/transferencias', {
    id_deposito_origen: ORIGEN,
    id_deposito_destino: DESTINO,
    observaciones: 'verificación automática de series',
    items: [{ id_producto: PRODUCTO, id_deposito_origen: ORIGEN, cantidad, series }],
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
}

async function main() {
  const login = await api('POST', '/api/auth/login', { identificador: USUARIO, contrasena: CONTRASENA });
  if (login.status !== 200) abortar(`login rechazado (HTTP ${login.status})`);
  token = login.json.token;

  const libresOrigen = await seriesLibres(ORIGEN);
  const libresAjeno  = await seriesLibres(AJENO);
  if (libresOrigen.length < 5) abortar(`hacen falta al menos 5 series libres del producto ${PRODUCTO} en el depósito ${ORIGEN}, hay ${libresOrigen.length}`);
  if (libresAjeno.length < 1)  abortar(`hace falta al menos 1 serie libre del producto ${PRODUCTO} en el depósito ${AJENO}, hay ${libresAjeno.length}`);

  console.log(`\nProducto ${PRODUCTO} · origen ${ORIGEN} · destino ${DESTINO} · ajeno ${AJENO}`);

  // Escenario: 3 unidades, emitida y despachada 2. Queda EN_TRANSITO con
  // cantidad_recibida = 0, que es lo que exige el caso de DESTINO → 400.
  // (A propósito NO se hace recepción parcial: PARCIAL implica recibida > 0 y
  // volvería imposible ese caso, además de mover stock de forma permanente.)
  const idT = await crearTransferencia(3);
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

  // Llenar la línea: ya tiene 1, la cantidad es 3.
  await api('POST', ruta, { id_serie: libresOrigen[2].id_serie, ubicacion: 'ORIGEN' });
  await api('POST', ruta, { id_serie: libresOrigen[3].id_serie, ubicacion: 'ORIGEN' });
  const r6 = await api('POST', ruta, { id_serie: libresOrigen[4].id_serie, ubicacion: 'ORIGEN' });
  comprobar('una serie de más para la cantidad de la línea', 400, r6.status, r6.json);

  const idAnulada = await crearTransferencia(1);
  const { linea: lineaAnulada } = await detalleDe(idAnulada);
  await anularDelTodo(idAnulada);
  const { estado: estadoAnulada } = await detalleDe(idAnulada);
  if (estadoAnulada !== 'ANULADA') abortar(`no se pudo dejar la transferencia en ANULADA, quedó ${estadoAnulada}`);
  const r7 = await api('POST', `/api/inventario/transferencias/${idAnulada}/detalle/${lineaAnulada.id_detalle}/series`,
    { id_serie: libresOrigen[4].id_serie, ubicacion: 'ORIGEN' });
  comprobar('transferencia ANULADA', 400, r7.status, r7.json);

  void idOtra;
}

main()
  .catch(err => { console.error('\nError inesperado:', err.message); fallos++; })
  .finally(async () => {
    await limpiar();
    console.log(`\n${pasados} ok, ${fallos} fallas\n`);
    process.exit(fallos > 0 ? 1 : 0);
  });

#!/usr/bin/env node
// Verificación de los números de serie en una venta: escribirlos a mano al
// crear la venta, completarlos después en una venta ya emitida, y buscarlos.
//
// El repo no tiene framework de pruebas de integración, así que ésta es la
// única cobertura de la validación de elegibilidad, que es el riesgo principal
// del diseño. Por eso se commitea: tiene que quedar re-ejecutable.
//
// Sin dependencias nuevas: fetch de Node contra la API local.
//
// ESTE SCRIPT ESCRIBE EN LA BASE Y NO ES REVERSIBLE DEL TODO: crea ventas
// reales (que descuentan stock y escriben kardex) y borra filas de
// compra_detalle_series. NO APUNTARLO A PRODUCCIÓN. Por eso exige
// VERIFICAR_SERIES_OK=si y comprueba que la base y la API sean locales antes
// de escribir nada; no alcanza con un comentario de advertencia.
//
//   VERIFICAR_SERIES_OK=si CONTRASENA=... node backend/scripts/verificar-series-venta.js
//
// Variables de entorno:
//   VERIFICAR_SERIES_OK  obligatoria, 'si' — confirma que es una base de prueba
//   CONTRASENA           obligatoria — sin valor por defecto, a propósito:
//                        una credencial real no se commitea
//   USUARIO              por defecto admin@megaelectra.com
//   API                  por defecto http://localhost:3050 (tiene que ser local)
//   PRODUCTO, DEPOSITO, SUCURSAL, CLIENTE, AJENO
// AJENO es un depósito que tiene al menos una serie libre del mismo producto,
// para probar que no se puede vender una serie que está en otro depósito.
//
// Qué deja atrás: anula las ventas que crea, así que el stock vuelve a su
// lugar y las series enganchadas se liberan.

const API        = process.env.API        || 'http://localhost:3050';
const USUARIO    = process.env.USUARIO    || 'admin@megaelectra.com';
const CONTRASENA = process.env.CONTRASENA || '';
const PRODUCTO   = Number(process.env.PRODUCTO || 60);
const DEPOSITO   = Number(process.env.DEPOSITO || 4);
const SUCURSAL   = Number(process.env.SUCURSAL || 4);
const CLIENTE    = Number(process.env.CLIENTE  || 1);
const AJENO      = Number(process.env.AJENO    || 6);
const PRODUCTO2  = Number(process.env.PRODUCTO2 || 6); // otro producto, para el mismo numero en dos

// Para comprobar en qué estado quedó cada serie, y para borrar al final las
// que el script crea: la API no expone ni una cosa ni la otra. El .env se
// carga por ruta absoluta para poder correr el script desde cualquier
// directorio, no sólo desde backend/.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const db = require('../config/db');

let token = '';
let fallos = 0;
let pasados = 0;
const creadas = [];
// Prefijo único por corrida, para no chocar con el UNIQUE (producto, numero)
// y para poder borrar después exactamente lo que creó esta corrida.
const PREFIJO = `VERIF-${Date.now()}`;
let n = 0;
const nuevoNumero = () => `${PREFIJO}-${++n}`;

// ── Candado contra producción ─────────────────────────────────────────────
// Corre ANTES de la primera escritura. La limpieza del .finally() también
// escribe, así que no puede correr si el candado no pasó: si el .env apunta a
// producción, ni el DELETE de limpieza tiene que llegar a ejecutarse.
let baseVerificada = false;

function abortar(mensaje) {
  // Lanza en vez de process.exit: salir acá se saltearía el .finally() que
  // anula las ventas y borra las series, y dejaría stock descontado.
  throw new Error(`No se puede verificar: ${mensaje}`);
}

async function exigirBaseDePrueba() {
  if (process.env.VERIFICAR_SERIES_OK !== 'si') {
    abortar('falta VERIFICAR_SERIES_OK=si. Este script escribe en la base (crea ventas, mueve stock, borra series) y no es del todo reversible.');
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

// ── Utilidades ────────────────────────────────────────────────────────────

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

async function estadoDeSeries(numeros) {
  if (!numeros.length) return {};
  const [filas] = await db.promise().query(
    `SELECT id_serie, numero_serie, estado, id_deposito_actual, id_venta_detalle
     FROM compra_detalle_series WHERE numero_serie IN (?) AND id_producto = ?`,
    [numeros, PRODUCTO]
  );
  return Object.fromEntries(filas.map(f => [f.numero_serie, f]));
}

async function seriesLibres(idDeposito) {
  const { status, json } = await api('GET', `/api/productos/${PRODUCTO}/series/${idDeposito}`);
  if (status !== 200) abortar(`no se pudieron listar las series del producto ${PRODUCTO} en el depósito ${idDeposito} (HTTP ${status})`);
  return json.series ?? [];
}

async function crearVenta(items, extra = {}) {
  const { status, json } = await api('POST', '/api/ventas', {
    tipo_venta: 'MENOR', id_sucursal: SUCURSAL, id_deposito: DEPOSITO, id_cliente: CLIENTE,
    condicion_pago: 'CONTADO', observaciones: 'verificación automática de series en ventas',
    items, ...extra,
  });
  if (status === 201 || status === 200) creadas.push(json.id_venta ?? json.id);
  return { status, json };
}

const item = (cantidad, extra = {}) => ({
  id_producto: PRODUCTO, cantidad, precio_unitario: 100, ...extra,
});

async function detalleDe(idVenta) {
  const { status, json } = await api('GET', `/api/ventas/${idVenta}`);
  if (status !== 200) abortar(`no se pudo leer la venta ${idVenta} (HTTP ${status})`);
  return json;
}

// Borra las series de prueba de ESTA corrida y las que haya dejado cualquier
// corrida anterior que se haya cortado antes de limpiar: así el script se
// repara solo en vez de ir acumulando basura.
// Acotado a lo que este script puede haber creado: el producto de prueba,
// origen MANUAL y sin compra ni venta detrás. Un 'DELETE ... LIKE VERIF-%' a
// secas borraría cualquier fila con ese prefijo, de cualquier producto y
// cualquier origen, sin forma de recuperarla.
async function borrarSeriesDeLaCorrida() {
  // Una venta DEVUELTA no se puede anular, asi que su unidad queda VENDIDA:
  // se la desengancha primero. Sólo toca filas con el prefijo de este
  // script, que nacieron acá.
  await db.promise().query(
    `UPDATE compra_detalle_series SET id_venta_detalle = NULL, estado = 'EN_STOCK', id_deposito_actual = ?
      WHERE numero_serie LIKE 'VERIF-%' AND origen = 'MANUAL' AND id_detalle IS NULL`,
    [DEPOSITO]
  );
  const [r] = await db.promise().query(
    `DELETE FROM compra_detalle_series
      WHERE numero_serie LIKE 'VERIF-%'
        AND origen = 'MANUAL' AND id_detalle IS NULL
        AND id_venta_detalle IS NULL`
  );
  if (r.affectedRows) console.log(`  (borradas ${r.affectedRows} series de prueba)`);
}

async function limpiar() {
  for (const id of creadas) {
    if (!id) continue;
    const { json } = await api('GET', `/api/ventas/${id}`);
    if (json?.estado === 'ANULADA') continue;
    await api('POST', `/api/ventas/${id}/anular`, { motivo: 'verificación automática' });
  }
  await borrarSeriesDeLaCorrida();
}

// Igual que api(), pero con un token distinto al del admin — para comprobar
// qué ve alguien con otros permisos.
async function apiCon(tk, metodo, ruta, cuerpo) {
  const anterior = token;
  if (tk) token = tk;
  try { return await api(metodo, ruta, cuerpo); }
  finally { token = anterior; }
}

// Un rol que puede ver inventario pero ninguna venta, si existe en esta base.
async function rolConInventarioSinVentas() {
  const [filas] = await db.promise().query(
    `SELECT r.id_rol
       FROM roles r
       JOIN rol_permiso rp ON rp.id_rol = r.id_rol
       JOIN permisos p     ON p.id_permiso = rp.id_permiso
      GROUP BY r.id_rol
     HAVING SUM(p.codigo IN ('inventario.ver','inventario.ver_todos_depositos')) > 0
        AND SUM(p.codigo LIKE 'ventas.ver\\_%') = 0
      LIMIT 1`
  );
  return filas[0]?.id_rol ?? null;
}

// Un token con otro rol sobre la MISMA sesión del admin (mismo jti): no crea
// sesiones ni usuarios, sólo cambia qué permisos resuelve el middleware.
function tokenConRol(id_rol, id_usuario) {
  const jwt = require('jsonwebtoken');
  const payload = jwt.decode(token);
  return jwt.sign(
    { jti: payload.jti, id_usuario: id_usuario ?? payload.id_usuario, rol: id_rol,
      id_sucursal: payload.id_sucursal, debe_cambiar_pass: payload.debe_cambiar_pass },
    process.env.JWT_SECRET, { expiresIn: '10m' }
  );
}


// Un rol que puede leer ventas pero solo las propias, si existe en esta base.
async function rolConVentasPropias() {
  const [filas] = await db.promise().query(
    `SELECT r.id_rol
       FROM roles r
       JOIN rol_permiso rp ON rp.id_rol = r.id_rol
       JOIN permisos p     ON p.id_permiso = rp.id_permiso
      GROUP BY r.id_rol
     HAVING SUM(p.codigo = 'ventas.ver_propias') > 0
        AND SUM(p.codigo IN ('ventas.ver_todas','ventas.ver_sucursal')) = 0
        AND SUM(p.codigo IN ('ventas.crear_menor','ventas.crear_mayor','ventas.editar_borrador')) > 0
      LIMIT 1`
  );
  return filas[0]?.id_rol ?? null;
}

// Otro usuario activo cualquiera, distinto del que inició sesión: para pedir
// como alguien que no es el vendedor de las ventas de prueba.
async function otroUsuarioId() {
  const yo = require('jsonwebtoken').decode(token)?.id_usuario;
  const [filas] = await db.promise().query(
    `SELECT id_usuario FROM usuarios WHERE activo = 1 AND id_usuario <> ? LIMIT 1`, [yo]
  );
  return filas[0]?.id_usuario ?? null;
}


// ── Casos ─────────────────────────────────────────────────────────────────

async function main() {
  await exigirBaseDePrueba();

  const login = await api('POST', '/api/auth/login', { identificador: USUARIO, contrasena: CONTRASENA });
  if (login.status !== 200) abortar(`no se pudo iniciar sesión (HTTP ${login.status})`);
  token = login.json.token;

  console.log('\n── Escribir series nuevas al crear la venta ──');

  const a1 = nuevoNumero(), a2 = nuevoNumero();
  const v1 = await crearVenta([item(2, { series_nuevas: [a1, a2] })]);
  comprobar('venta con dos series escritas', 201, v1.status, v1.json);

  if (v1.status === 201) {
    const det = await detalleDe(v1.json.id_venta ?? v1.json.id);
    const filas = (det.detalle ?? []).filter(d => Number(d.cantidad) === 1);
    comprobar('la linea se partio en dos filas de 1', 2, filas.length);
    const textos = (det.detalle ?? []).map(d => d.numero_serie).filter(Boolean).sort();
    comprobar('cada fila lleva su numero', [a1, a2].sort().join('|'), textos.join('|'));

    const est = await estadoDeSeries([a1, a2]);
    comprobar('la primera quedo VENDIDA', 'VENDIDA', est[a1]?.estado, est[a1]);
    comprobar('la segunda quedo VENDIDA', 'VENDIDA', est[a2]?.estado, est[a2]);
    comprobar('la primera quedo ligada a una linea', true, Number(est[a1]?.id_venta_detalle) > 0);
  }

  console.log('\n── Rechazos al escribir ──');

  const dup = nuevoNumero();
  const vDup = await crearVenta([item(2, { series_nuevas: [dup, dup] })]);
  comprobar('el mismo numero dos veces en la linea', 400, vDup.status, vDup.json);
  const estDup = await estadoDeSeries([dup]);
  comprobar('no se creo ninguna unidad por el duplicado', 0, Object.keys(estDup).length);

  const sobra = await crearVenta([item(1, { series_nuevas: [nuevoNumero(), nuevoNumero()] })]);
  comprobar('mas series que unidades', 400, sobra.status, sobra.json);

  console.log('\n── Un numero que ya existe ──');

  const libresAca = await seriesLibres(DEPOSITO);
  if (libresAca.length < 2) abortar(`el producto ${PRODUCTO} necesita 2 series libres en el depósito ${DEPOSITO} y tiene ${libresAca.length}`);
  const existente = libresAca[0];

  const vEng = await crearVenta([item(1, { series_nuevas: [existente.numero_serie] })]);
  comprobar('escribir el numero de una unidad que esta aca', 201, vEng.status, vEng.json);
  if (vEng.status === 201) {
    const [[fila]] = await db.promise().query(
      `SELECT COUNT(*) AS n FROM compra_detalle_series WHERE numero_serie = ? AND id_producto = ?`,
      [existente.numero_serie, PRODUCTO]
    );
    comprobar('se engancho la que ya existia, no se duplico', 1, Number(fila.n));
  }

  const libresAjeno = await seriesLibres(AJENO);
  if (libresAjeno.length) {
    const vOtro = await crearVenta([item(1, { series_nuevas: [libresAjeno[0].numero_serie] })]);
    comprobar('escribir el numero de una unidad de otro deposito', 400, vOtro.status, vOtro.json);
  } else {
    console.log(`  (salteado: el depósito ajeno ${AJENO} no tiene series libres del producto ${PRODUCTO})`);
  }

  const vVendida = await crearVenta([item(1, { series_nuevas: [a1] })]);
  comprobar('escribir el numero de una unidad ya vendida', 400, vVendida.status, vVendida.json);

  console.log('\n── Dos ventas a la vez por la misma unidad ──');

  const disputada = libresAca[1];
  const [c1, c2] = await Promise.all([
    crearVenta([item(1, { series_nuevas: [disputada.numero_serie] })]),
    crearVenta([item(1, { series_nuevas: [disputada.numero_serie] })]),
  ]);
  const ganadoras = [c1, c2].filter(r => r.status === 201).length;
  comprobar('solo una de las dos ventas se queda la unidad', 1, ganadoras, { c1: c1.status, c2: c2.status });
  const [[cnt]] = await db.promise().query(
    `SELECT COUNT(*) AS n FROM compra_detalle_series WHERE numero_serie = ? AND id_producto = ? AND estado = 'VENDIDA'`,
    [disputada.numero_serie, PRODUCTO]
  );
  comprobar('la unidad disputada quedo vendida una sola vez', 1, Number(cnt.n));

  console.log('\n── Varias series en una venta ya emitida ──');

  const vEmit = await crearVenta([item(2)]);
  if (vEmit.status !== 201) abortar(`no se pudo crear la venta para el caso de emitida (HTTP ${vEmit.status})`);
  const idEmit = vEmit.json.id_venta ?? vEmit.json.id;
  const emitir = await api('POST', `/api/ventas/${idEmit}/emitir`, {});
  comprobar('la venta se emite', 200, emitir.status, emitir.json);

  const detEmit = await detalleDe(idEmit);
  const linea = detEmit.detalle[0];
  const totalAntes = Number(detEmit.total);

  const e1 = nuevoNumero(), e2 = nuevoNumero(), e3 = nuevoNumero();
  const p1 = await api('POST', `/api/ventas/detalle/${linea.id_detalle}/series`, { numero_serie: e1 });
  comprobar('agregar la primera serie a la linea de 2', 201, p1.status, p1.json);

  const p2 = await api('POST', `/api/ventas/detalle/${linea.id_detalle}/series`, { numero_serie: e2 });
  comprobar('agregar la segunda', 201, p2.status, p2.json);

  const tras2 = await detalleDe(idEmit);
  comprobar('la linea NO se partio', 1, tras2.detalle.length);
  comprobar('la linea sigue siendo de 2 unidades', 2, Number(tras2.detalle[0].cantidad));
  comprobar('el texto quedo con las dos', `${e1}, ${e2}`, tras2.detalle[0].numero_serie);
  comprobar('la linea devuelve 2 series', 2, (tras2.detalle[0].series ?? []).length);
  comprobar('el total de la venta no cambio', totalAntes, Number(tras2.total));

  const p3 = await api('POST', `/api/ventas/detalle/${linea.id_detalle}/series`, { numero_serie: e3 });
  comprobar('la tercera no entra en una linea de 2', 400, p3.status, p3.json);

  const idSerie1 = p1.json?.id_serie;
  const d1 = await api('DELETE', `/api/ventas/detalle/${linea.id_detalle}/series/${idSerie1}`);
  comprobar('quitar la escrita a mano', 200, d1.status, d1.json);
  const estQuitada = await estadoDeSeries([e1]);
  comprobar('la escrita a mano vuelve al stock, no se borra', `EN_STOCK@${DEPOSITO}`,
    `${estQuitada[e1]?.estado}@${estQuitada[e1]?.id_deposito_actual}`, estQuitada[e1]);

  const tras3 = await detalleDe(idEmit);
  comprobar('el texto quedo solo con la que queda', e2, tras3.detalle[0].numero_serie);

  const d2 = await api('DELETE', `/api/ventas/detalle/${linea.id_detalle}/series/${idSerie1}`);
  comprobar('quitar una serie que ya no cuelga de la linea', 404, d2.status, d2.json);

  // Una unidad que ya estaba en el inventario antes: se engancha por id_serie
  // y al quitarla vuelve al stock del depósito de la venta, sin borrarse. Se
  // usa una creada por este mismo script (vendida y liberada al anular) para
  // no tocar nunca una unidad real del inventario del usuario.
  const propia = nuevoNumero();
  const vPropia = await crearVenta([item(1, { series_nuevas: [propia] })]);
  if (vPropia.status === 201) {
    await api('POST', `/api/ventas/${vPropia.json.id_venta ?? vPropia.json.id}/anular`, { motivo: 'verificación automática' });
    const idPropia = (await estadoDeSeries([propia]))[propia]?.id_serie;
    const pc = await api('POST', `/api/ventas/detalle/${linea.id_detalle}/series`, { id_serie: idPropia });
    comprobar('enganchar una unidad que ya estaba en el inventario', 201, pc.status, pc.json);
    const dc = await api('DELETE', `/api/ventas/detalle/${linea.id_detalle}/series/${idPropia}`);
    comprobar('quitarla responde 200', 200, dc.status, dc.json);
    const [[q]] = await db.promise().query(
      `SELECT estado, id_deposito_actual FROM compra_detalle_series WHERE id_serie = ?`, [idPropia]
    );
    comprobar('volvio EN_STOCK al deposito, sin borrarse', `EN_STOCK@${DEPOSITO}`, `${q?.estado}@${q?.id_deposito_actual}`);
  }

  await api('POST', `/api/ventas/${idEmit}/anular`, { motivo: 'verificación automática' });
  const pAnulada = await api('POST', `/api/ventas/detalle/${linea.id_detalle}/series`, { numero_serie: nuevoNumero() });
  comprobar('no se puede agregar en una venta anulada', 400, pAnulada.status, pAnulada.json);

  console.log('\n── Bajar la cantidad de un borrador con series ──');

  const vBaja = await crearVenta([item(2, { series_nuevas: [nuevoNumero(), nuevoNumero()] })]);
  if (vBaja.status === 201) {
    const idBaja = vBaja.json.id_venta ?? vBaja.json.id;
    const put = await api('PUT', `/api/ventas/${idBaja}`, {
      tipo_venta: 'MENOR', id_sucursal: SUCURSAL, id_deposito: DEPOSITO, id_cliente: CLIENTE,
      condicion_pago: 'CONTADO', id_moneda: 1, tipo_cambio: 1, items: [item(1)],
    });
    comprobar('bajar la cantidad a 1 sin series', 200, put.status, put.json);
    const [[huerfanas]] = await db.promise().query(
      `SELECT COUNT(*) AS n FROM compra_detalle_series cds
        LEFT JOIN venta_detalle vd ON vd.id_detalle = cds.id_venta_detalle
        WHERE cds.estado = 'VENDIDA' AND cds.id_venta_detalle IS NOT NULL AND vd.id_detalle IS NULL`
    );
    comprobar('no quedaron unidades VENDIDA huerfanas', 0, Number(huerfanas.n));
  }

  console.log('\n── Buscar una unidad por numero de serie ──');

  const buscar = (numero, tk) => apiCon(tk, 'GET', `/api/inventario/series/buscar?numero=${encodeURIComponent(numero)}`);

  // Una unidad EN_STOCK: se crea vendiendola y anulando la venta, que la
  // devuelve al deposito.
  const bStock = nuevoNumero();
  const vStock = await crearVenta([item(1, { series_nuevas: [bStock] })]);
  if (vStock.status === 201) {
    await api('POST', `/api/ventas/${vStock.json.id_venta ?? vStock.json.id}/anular`, { motivo: 'verificación automática' });
  }
  const rStock = await buscar(bStock);
  comprobar('buscar una unidad en stock responde 200', 200, rStock.status, rStock.json);
  comprobar('el numero exacto da un solo resultado', 1, (rStock.json?.resultados ?? []).length);
  comprobar('marcado como exacto', true, rStock.json?.exacto);
  comprobar('viene el deposito donde esta', DEPOSITO, rStock.json?.resultados?.[0]?.deposito?.id_deposito);
  comprobar('sin bloque de venta', null, rStock.json?.resultados?.[0]?.venta);
  comprobar('viene el producto', PRODUCTO, rStock.json?.resultados?.[0]?.producto?.id_producto);

  // Una unidad VENDIDA en una venta emitida.
  const bVend = nuevoNumero();
  const vVend = await crearVenta([item(1, { series_nuevas: [bVend] })]);
  if (vVend.status !== 201) abortar(`no se pudo crear la venta del caso vendida (HTTP ${vVend.status})`);
  const idVend = vVend.json.id_venta ?? vVend.json.id;
  await api('POST', `/api/ventas/${idVend}/emitir`, {});
  const { json: ventaVend } = await api('GET', `/api/ventas/${idVend}`);
  const rVend = await buscar(bVend);
  const resVend = rVend.json?.resultados?.[0];
  comprobar('la vendida figura como VENDIDA', 'VENDIDA', resVend?.estado);
  comprobar('con el numero de la venta', ventaVend?.numero, resVend?.venta?.numero);
  comprobar('y con el cliente, que el admin puede ver', true, Boolean(resVend?.venta?.cliente));
  comprobar('sin devolucion todavia', null, resVend?.venta?.devolucion);

  // Con un token de un rol con permiso de inventario pero ninguno de lectura
  // de ventas, los datos comerciales no viajan. Se firma sobre la MISMA
  // sesion del admin (mismo jti) cambiando solo el rol: no escribe nada.
  const rolSinVentas = await rolConInventarioSinVentas();
  if (rolSinVentas) {
    const tkSinVentas = tokenConRol(rolSinVentas);
    const rSin = await buscar(bVend, tkSinVentas);
    const vSin = rSin.json?.resultados?.[0]?.venta;
    comprobar('sin permiso de ventas igual encuentra la unidad', 200, rSin.status, rSin.json);
    comprobar('y le dice en que venta salio', ventaVend?.numero, vSin?.numero);
    comprobar('pero sin cliente', true, vSin !== undefined && vSin !== null && !('cliente' in vSin));
    comprobar('sin vendedor', true, vSin !== undefined && vSin !== null && !('vendedor' in vSin));
    comprobar('y sin total', true, vSin !== undefined && vSin !== null && !('total' in vSin));
  }

  // Una devolucion viva sobre esa venta se avisa; una rechazada no.
  const dev = await api('POST', `/api/ventas/${idVend}/devoluciones`, {
    motivo: 'verificación automática', items: [{ id_producto: PRODUCTO, cantidad: 1 }],
  });
  if (dev.status === 201 || dev.status === 200) {
    const idDev = dev.json.id_devolucion ?? dev.json.id;
    const rDev = await buscar(bVend);
    // crearDevolucion las inserta ya APROBADA (la devolucion directa no pasa
    // por aprobacion); la rechazada se simula en la base, porque por API no
    // se puede rechazar una que ya esta aprobada.
    comprobar('avisa la devolucion de la venta', 'APROBADA', rDev.json?.resultados?.[0]?.venta?.devolucion);
    await db.promise().query(`UPDATE devoluciones_venta SET estado = 'RECHAZADA' WHERE id_devolucion = ?`, [idDev]);
    const rRech = await buscar(bVend);
    comprobar('una devolucion rechazada no se avisa', null, rRech.json?.resultados?.[0]?.venta?.devolucion);
  } else {
    comprobar('se pudo crear la devolucion de prueba', 201, dev.status, dev.json);
  }

  // El mismo numero en dos productos distintos: dos resultados.
  const bDoble = nuevoNumero();
  const vD1 = await crearVenta([item(1, { series_nuevas: [bDoble] })]);
  const vD2 = await crearVenta([{ id_producto: PRODUCTO2, cantidad: 1, precio_unitario: 100, series_nuevas: [bDoble] }]);
  comprobar('el mismo numero se acepta en otro producto', 201, vD2.status, vD2.json);
  if (vD1.status === 201 && vD2.status === 201) {
    const rDoble = await buscar(bDoble);
    comprobar('el mismo numero en dos productos da dos resultados', 2, (rDoble.json?.resultados ?? []).length);
    const prods = (rDoble.json?.resultados ?? []).map(r => r.producto.id_producto).sort((a, b) => a - b);
    comprobar('y son de los dos productos', [PRODUCTO, PRODUCTO2].sort((a, b) => a - b).join('|'), prods.join('|'));
  }

  // Un trozo del numero: ya no es exacto, pero encuentra por "contiene".
  const rParcial = await buscar(PREFIJO);
  comprobar('un trozo del numero no es exacto', false, rParcial.json?.exacto);
  comprobar('y encuentra por contiene', true, (rParcial.json?.resultados ?? []).length > 0);

  // Los comodines del LIKE van escapados: '%' no devuelve el inventario entero.
  const rComodin = await buscar('%%%');
  comprobar('buscar comodines no devuelve todo', 0, (rComodin.json?.resultados ?? []).length);

  // Menos de 3 caracteres: 400.
  const rCorto = await buscar('ab');
  comprobar('menos de 3 caracteres se rechaza', 400, rCorto.status, rCorto.json);

  // Un numero que no existe: lista vacia, no 404.
  const rNada = await buscar('NO-EXISTE-ESTE-NUMERO-XYZ');
  comprobar('un numero inexistente responde 200', 200, rNada.status, rNada.json);
  comprobar('con la lista vacia', 0, (rNada.json?.resultados ?? []).length);

  console.log('\n── Arreglos del review final ──');

  // (1) El texto viejo cargado a mano no se pierde sin dejar rastro: queda en
  // la auditoria con datos_antes.
  const vTexto = await crearVenta([item(2)]);
  if (vTexto.status === 201) {
    const idTexto = vTexto.json.id_venta ?? vTexto.json.id;
    await api('POST', `/api/ventas/${idTexto}/emitir`, {});
    const detTexto = await detalleDe(idTexto);
    const lineaTexto = detTexto.detalle[0];
    await db.promise().query(
      `UPDATE venta_detalle SET numero_serie = 'TEXTO-VIEJO-A, TEXTO-VIEJO-B' WHERE id_detalle = ?`,
      [lineaTexto.id_detalle]
    );
    const pTexto = await api('POST', `/api/ventas/detalle/${lineaTexto.id_detalle}/series`, { numero_serie: nuevoNumero() });
    comprobar('agregar sobre una linea con texto viejo', 201, pTexto.status, pTexto.json);
    const [[aud]] = await db.promise().query(
      `SELECT datos_antes FROM auditoria
        WHERE tabla = 'venta_detalle' AND id_registro = ? AND datos_antes IS NOT NULL
        ORDER BY id_auditoria DESC LIMIT 1`, [String(lineaTexto.id_detalle)]
    );
    comprobar('el texto que se piso quedo en la auditoria', true,
      Boolean(aud?.datos_antes?.includes('TEXTO-VIEJO-A')), aud);
  }

  // (3) El texto de la columna no puede pasar de 255 caracteres: la base no
  // es estricta y lo cortaria a la mitad de un numero.
  const vLargo = await crearVenta([item(4)]);
  if (vLargo.status === 201) {
    const idLargo = vLargo.json.id_venta ?? vLargo.json.id;
    await api('POST', `/api/ventas/${idLargo}/emitir`, {});
    const lineaLargo = (await detalleDe(idLargo)).detalle[0];
    let ultimo = null;
    for (let i = 0; i < 4; i++) {
      ultimo = await api('POST', `/api/ventas/detalle/${lineaLargo.id_detalle}/series`,
        { numero_serie: `${PREFIJO}-L${i}-${'X'.repeat(47)}` });
    }
    comprobar('el cuarto numero largo se rechaza en vez de cortarse', 400, ultimo.status, ultimo.json);
    const [[fila]] = await db.promise().query(
      `SELECT numero_serie FROM venta_detalle WHERE id_detalle = ?`, [lineaLargo.id_detalle]
    );
    comprobar('y lo guardado entra en la columna', true, (fila.numero_serie ?? '').length <= 255);
  }

  // (4) Los endpoints de series respetan el alcance de la venta: alguien con
  // ver_propias no puede tocar la venta de otro vendedor.
  const rolPropias = await rolConVentasPropias();
  const OTRO_USUARIO = await otroUsuarioId();
  if (rolPropias && OTRO_USUARIO) {
    const vAjena = await crearVenta([item(1)]);
    if (vAjena.status === 201) {
      const idAjena = vAjena.json.id_venta ?? vAjena.json.id;
      await api('POST', `/api/ventas/${idAjena}/emitir`, {});
      const lineaAjena = (await detalleDe(idAjena)).detalle[0];
      // El vendedor de la venta es el admin; se pide con un token de otro
      // usuario del rol que solo ve lo propio.
      const tkPropias = tokenConRol(rolPropias, OTRO_USUARIO);
      const pAjena = await apiCon(tkPropias, 'POST', `/api/ventas/detalle/${lineaAjena.id_detalle}/series`,
        { numero_serie: nuevoNumero() });
      comprobar('no se puede agregar una serie a la venta de otro', 403, pAjena.status, pAjena.json);
      const dAjena = await apiCon(tkPropias, 'DELETE', `/api/ventas/detalle/${lineaAjena.id_detalle}/series/1`);
      comprobar('ni quitarla', 403, dAjena.status, dAjena.json);
    }
  }

  // (2) El buscador no muestra datos comerciales de una venta que el usuario
  // no podria abrir: con ver_propias y sin ser el vendedor, no viajan.
  if (rolPropias && OTRO_USUARIO) {
    const bAjeno = nuevoNumero();
    const vB = await crearVenta([item(1, { series_nuevas: [bAjeno] })]);
    if (vB.status === 201) {
      await api('POST', `/api/ventas/${vB.json.id_venta ?? vB.json.id}/emitir`, {});
      const rB = await apiCon(tokenConRol(rolPropias, OTRO_USUARIO), 'GET',
        `/api/inventario/series/buscar?numero=${encodeURIComponent(bAjeno)}`);
      const vista = rB.json?.resultados?.[0]?.venta;
      comprobar('el buscador igual encuentra la unidad vendida por otro', 'VENDIDA', rB.json?.resultados?.[0]?.estado);
      comprobar('pero sin el cliente de una venta que no podria abrir', true,
        vista !== undefined && vista !== null && !('cliente' in vista), vista);
    }
  }

  console.log('\n── Anular devuelve las unidades ──');

  if (v1.status === 201) {
    await api('POST', `/api/ventas/${v1.json.id_venta ?? v1.json.id}/anular`, { motivo: 'verificación automática' });
    const est = await estadoDeSeries([a1, a2]);
    comprobar('la escrita a mano vuelve a EN_STOCK al anular', 'EN_STOCK', est[a1]?.estado, est[a1]);
  }
}

main()
  .catch(err => { fallos++; console.error(`\n${err.message}`); })
  .finally(async () => {
    if (baseVerificada) {
      console.log('\n── Limpieza ──');
      try { await limpiar(); } catch (err) { console.error(`  (falló la limpieza: ${err.message})`); }
    }
    console.log(`\n${pasados} ok, ${fallos} fallas`);
    await db.promise().end().catch(() => {});
    process.exitCode = fallos ? 1 : 0;
  });

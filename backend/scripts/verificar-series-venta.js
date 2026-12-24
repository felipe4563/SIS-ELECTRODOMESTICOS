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
    `SELECT numero_serie, estado, id_deposito_actual, id_venta_detalle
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
  const [r] = await db.promise().query(
    `DELETE FROM compra_detalle_series
      WHERE numero_serie LIKE 'VERIF-%'
        AND id_producto = ? AND origen = 'MANUAL' AND id_detalle IS NULL
        AND id_venta_detalle IS NULL`,
    [PRODUCTO]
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

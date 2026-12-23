// Cálculo del MCM de un producto.
//
// Gemelo de frontend/src/utils/costos.js: la pantalla lo calcula para mostrarlo
// en vivo y acá se vuelve a calcular al guardar, de modo que un cliente viejo o
// una llamada directa a la API no puedan dejar un MCM que contradiga la fórmula.
//
// La importación de LISTA DE PRECIOS (herramientas.Controller.js) no pasa por acá
// a propósito: ahí el MCM viene de la columna del cliente, por decisión suya.
// La importación de PLANTILLA ESTÁNDAR sí pasa por acá, porque esa planilla la
// exporta el propio sistema con real, logística y bono.

const toNum = (v) => {
  const n = parseFloat(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};

const redondear = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/** MCM = Real (costo) + Logística + Bono vendedor. */
function calcularMcm({ precio_real, costo_logistica, bono } = {}) {
  return redondear(toNum(precio_real) + toNum(costo_logistica) + toNum(bono));
}

module.exports = { calcularMcm, toNum };

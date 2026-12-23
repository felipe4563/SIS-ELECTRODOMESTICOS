// Cálculo de costos de un producto.
//
// El MCM incluye el bono del vendedor. Por eso la utilidad NO vuelve a
// restarlo: si lo hiciera, el bono se descontaría dos veces.

export const toNum = (v) => {
  const n = parseFloat(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};

const redondear = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/** MCM = Real (costo) + Logística + Bono vendedor. */
export function calcularMcm({ precio_real, costo_logistica, bono } = {}) {
  return redondear(toNum(precio_real) + toNum(costo_logistica) + toNum(bono));
}

/** Costo total, utilidad y margen a partir del MCM y el precio público. */
export function calcularResumenCostos({ costo_mcm, precio_publico } = {}) {
  const costo_total = toNum(costo_mcm);
  const utilidad = redondear(toNum(precio_publico) - costo_total);
  const margen = costo_total > 0 ? (utilidad / costo_total) * 100 : 0;
  return { costo_total, utilidad, margen };
}

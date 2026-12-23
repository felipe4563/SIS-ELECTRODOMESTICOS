import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcularMcm, calcularResumenCostos } from './costos.js';

test('el MCM suma real, logistica y bono', () => {
  assert.equal(calcularMcm({ precio_real: 3500, costo_logistica: 50, bono: 50 }), 3600);
});

test('el MCM trata los campos vacios como cero', () => {
  assert.equal(calcularMcm({ precio_real: '', costo_logistica: null, bono: undefined }), 0);
  assert.equal(calcularMcm({ precio_real: '3500', costo_logistica: '', bono: 'abc' }), 3500);
});

test('el MCM redondea a dos decimales', () => {
  assert.equal(calcularMcm({ precio_real: 10.005, costo_logistica: 0, bono: 0 }), 10.01);
});

test('un producto sin bono no cambia respecto de real mas logistica', () => {
  assert.equal(calcularMcm({ precio_real: 3500, costo_logistica: 50, bono: 0 }), 3550);
});

test('la utilidad no vuelve a restar el bono', () => {
  const r = calcularResumenCostos({ costo_mcm: 3600, precio_publico: 4100 });
  assert.equal(r.costo_total, 3600);
  assert.equal(r.utilidad, 500);
  assert.equal(Number(r.margen.toFixed(1)), 13.9);
});

test('la utilidad puede ser negativa', () => {
  const r = calcularResumenCostos({ costo_mcm: 4000, precio_publico: 3600 });
  assert.equal(r.utilidad, -400);
});

test('margen cero cuando el costo es cero', () => {
  assert.equal(calcularResumenCostos({ costo_mcm: 0, precio_publico: 100 }).margen, 0);
});

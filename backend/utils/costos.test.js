const { test } = require('node:test');
const assert = require('node:assert/strict');
const { calcularMcm, toNum } = require('./costos');

test('el MCM suma real, logistica y bono', () => {
  assert.equal(calcularMcm({ precio_real: 3500, costo_logistica: 50, bono: 50 }), 3600);
});

test('el MCM trata los campos vacios como cero', () => {
  assert.equal(calcularMcm({ precio_real: '', costo_logistica: null, bono: undefined }), 0);
});

test('el MCM redondea a dos decimales', () => {
  assert.equal(calcularMcm({ precio_real: 10.005, costo_logistica: 0, bono: 0 }), 10.01);
});

test('ignora un costo_mcm recibido desde afuera', () => {
  assert.equal(calcularMcm({ precio_real: 100, costo_logistica: 0, bono: 0, costo_mcm: 99999 }), 100);
});

test('acepta decimales con coma, igual que el controlador', () => {
  assert.equal(calcularMcm({ precio_real: '1,5', costo_logistica: '0,25', bono: 0 }), 1.75);
});

test('toNum es el unico parser: el controlador usa este mismo', () => {
  assert.equal(toNum('1,5'), 1.5);
  assert.equal(toNum('abc'), 0);
  assert.equal(toNum(null), 0);
  assert.equal(toNum('3500'), 3500);
});

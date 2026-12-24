const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizarSeriesEscritas, textoDeSeries, cupoDeLinea } = require('./seriesVenta');

// ── Normalizar lo que el usuario escribió ─────────────────────────────────

test('normaliza y trimea los numeros escritos', () => {
  assert.deepEqual(normalizarSeriesEscritas([' SN-001 ', 'SN-002']), { ok: true, numeros: ['SN-001', 'SN-002'] });
});

test('descarta los vacios sin fallar', () => {
  assert.deepEqual(normalizarSeriesEscritas(['SN-001', '   ', '']), { ok: true, numeros: ['SN-001'] });
});

test('rechaza duplicados ignorando mayusculas', () => {
  assert.equal(normalizarSeriesEscritas(['sn-001', 'SN-001']).ok, false);
});

test('rechaza lo que no es array', () => {
  assert.equal(normalizarSeriesEscritas('SN-001').ok, false);
});

test('rechaza un numero de mas de 100 caracteres', () => {
  assert.equal(normalizarSeriesEscritas(['x'.repeat(101)]).ok, false);
});

test('acepta un numero de exactamente 100 caracteres', () => {
  assert.equal(normalizarSeriesEscritas(['x'.repeat(100)]).ok, true);
});

test('rechaza un elemento que no es string', () => {
  assert.equal(normalizarSeriesEscritas([123]).ok, false);
});

test('sin valor es una lista vacia valida', () => {
  assert.deepEqual(normalizarSeriesEscritas(undefined), { ok: true, numeros: [] });
});

// ── Texto de la línea ─────────────────────────────────────────────────────

test('el texto de la linea une con coma y espacio', () => {
  assert.equal(textoDeSeries(['SN-001', 'SN-002']), 'SN-001, SN-002');
});

test('sin series el texto es null', () => {
  assert.equal(textoDeSeries([]), null);
});

// ── Cupo de la línea ──────────────────────────────────────────────────────

test('el cupo descuenta lo ya enganchado', () => {
  assert.equal(cupoDeLinea(2, 1), 1);
});

test('el cupo nunca es negativo', () => {
  assert.equal(cupoDeLinea(2, 5), 0);
});

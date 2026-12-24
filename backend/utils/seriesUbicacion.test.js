const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ubicacionesPosibles, permiteElegirExistente } = require('./seriesUbicacion');

test('en borrador y solicitada la unidad solo puede estar en el origen', () => {
  const linea = { cantidad_enviada: 3, cantidad_despachada: 0, cantidad_recibida: 0 };
  assert.deepEqual(ubicacionesPosibles('BORRADOR', linea), ['ORIGEN']);
  assert.deepEqual(ubicacionesPosibles('SOLICITADA', linea), ['ORIGEN']);
});

test('despachada del todo y sin recibir: solo transito', () => {
  assert.deepEqual(
    ubicacionesPosibles('EN_TRANSITO', { cantidad_enviada: 3, cantidad_despachada: 3, cantidad_recibida: 0 }),
    ['TRANSITO']
  );
});

test('despachada a medias: queda stock en el origen y unidades viajando', () => {
  assert.deepEqual(
    ubicacionesPosibles('EN_TRANSITO', { cantidad_enviada: 3, cantidad_despachada: 1, cantidad_recibida: 0 }),
    ['ORIGEN', 'TRANSITO']
  );
});

test('parcial con unidades en los tres lados a la vez', () => {
  assert.deepEqual(
    ubicacionesPosibles('PARCIAL', { cantidad_enviada: 5, cantidad_despachada: 4, cantidad_recibida: 2 }),
    ['ORIGEN', 'TRANSITO', 'DESTINO']
  );
});

test('recibida del todo: solo destino', () => {
  assert.deepEqual(
    ubicacionesPosibles('RECIBIDA', { cantidad_enviada: 3, cantidad_despachada: 3, cantidad_recibida: 3 }),
    ['DESTINO']
  );
});

test('anulada no admite ninguna ubicacion', () => {
  assert.deepEqual(
    ubicacionesPosibles('ANULADA', { cantidad_enviada: 3, cantidad_despachada: 3, cantidad_recibida: 3 }),
    []
  );
});

test('un estado desconocido no admite ninguna ubicacion', () => {
  assert.deepEqual(ubicacionesPosibles('LO_QUE_SEA', { cantidad_enviada: 1, cantidad_despachada: 0, cantidad_recibida: 0 }), []);
});

test('los contadores llegan como texto desde la base', () => {
  assert.deepEqual(
    ubicacionesPosibles('PARCIAL', { cantidad_enviada: '5.00', cantidad_despachada: '4.00', cantidad_recibida: '2.00' }),
    ['ORIGEN', 'TRANSITO', 'DESTINO']
  );
});

test('en transito no se puede elegir una serie existente', () => {
  assert.equal(permiteElegirExistente('TRANSITO'), false);
  assert.equal(permiteElegirExistente('ORIGEN'), true);
  assert.equal(permiteElegirExistente('DESTINO'), true);
});

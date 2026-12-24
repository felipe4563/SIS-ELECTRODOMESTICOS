const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ubicacionesPosibles, permiteElegirExistente, cupoPorUbicacion } = require('./seriesUbicacion');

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

// ── Cupo por ubicación ───────────────────────────────────────────────────────
// Contar las series de la línea entera contra cantidad_enviada deja cargar más
// unidades en un lado de las que físicamente hay ahí: 3 series "en tránsito"
// cuando sólo viaja una quedan atrapadas EN_TRANSITO cuando la transferencia
// se recibe, sin pantalla que las desarme.

test('en borrador el cupo del origen es todo lo pedido', () => {
  assert.equal(cupoPorUbicacion('BORRADOR', 'ORIGEN', { cantidad_enviada: 3, cantidad_despachada: 0, cantidad_recibida: 0 }), 3);
  assert.equal(cupoPorUbicacion('SOLICITADA', 'ORIGEN', { cantidad_enviada: 3, cantidad_despachada: 0, cantidad_recibida: 0 }), 3);
});

test('despachado a medias: el cupo se reparte entre origen y transito', () => {
  const linea = { cantidad_enviada: 3, cantidad_despachada: 2, cantidad_recibida: 0 };
  assert.equal(cupoPorUbicacion('EN_TRANSITO', 'ORIGEN', linea), 1);
  assert.equal(cupoPorUbicacion('EN_TRANSITO', 'TRANSITO', linea), 2);
  assert.equal(cupoPorUbicacion('EN_TRANSITO', 'DESTINO', linea), 0);
});

test('parcial: una sola unidad sigue viajando aunque la linea pida tres', () => {
  const linea = { cantidad_enviada: 3, cantidad_despachada: 3, cantidad_recibida: 2 };
  assert.equal(cupoPorUbicacion('PARCIAL', 'ORIGEN', linea), 0);
  assert.equal(cupoPorUbicacion('PARCIAL', 'TRANSITO', linea), 1);
  assert.equal(cupoPorUbicacion('PARCIAL', 'DESTINO', linea), 2);
});

test('recibida entera: todo el cupo esta en el destino', () => {
  const linea = { cantidad_enviada: 4, cantidad_despachada: 4, cantidad_recibida: 4 };
  assert.equal(cupoPorUbicacion('RECIBIDA', 'ORIGEN', linea), 0);
  assert.equal(cupoPorUbicacion('RECIBIDA', 'TRANSITO', linea), 0);
  assert.equal(cupoPorUbicacion('RECIBIDA', 'DESTINO', linea), 4);
});

test('una transferencia anulada no tiene cupo en ninguna ubicacion', () => {
  const linea = { cantidad_enviada: 3, cantidad_despachada: 3, cantidad_recibida: 0 };
  for (const u of ['ORIGEN', 'TRANSITO', 'DESTINO']) {
    assert.equal(cupoPorUbicacion('ANULADA', u, linea), 0);
  }
});

test('el cupo nunca es negativo y acepta contadores en texto', () => {
  assert.equal(cupoPorUbicacion('PARCIAL', 'TRANSITO', { cantidad_enviada: '2.00', cantidad_despachada: '2.00', cantidad_recibida: '2.00' }), 0);
  assert.equal(cupoPorUbicacion('PARCIAL', 'ORIGEN', { cantidad_enviada: '2.00', cantidad_despachada: '3.00', cantidad_recibida: '0.00' }), 0);
});

test('una ubicacion desconocida no tiene cupo', () => {
  assert.equal(cupoPorUbicacion('PARCIAL', 'LA_LUNA', { cantidad_enviada: 3, cantidad_despachada: 1, cantidad_recibida: 1 }), 0);
});

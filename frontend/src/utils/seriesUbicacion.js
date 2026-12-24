// Dónde puede estar físicamente una unidad de una línea de transferencia.
//
// Gemelo de backend/utils/seriesUbicacion.js: la pantalla la usa para saber si
// tiene que preguntar la ubicación, y el servidor la vuelve a aplicar al
// guardar. Si cambia una, cambian las dos.
//
// Para cargarle el número de serie a una unidad hay que saber dónde está, y eso
// cambia a lo largo del viaje: antes de salir está EN_STOCK en el depósito de
// origen, despachada está EN_TRANSITO (conservando el origen en
// id_deposito_actual, ver moverATransito), y recibida vuelve a EN_STOCK pero en
// el destino. Una transferencia PARCIAL tiene unidades en los tres lados a la
// vez, así que esto devuelve una lista, no un valor.
//
// Quien carga la serie es quien tiene el equipo en la mano: el servidor usa
// esta lista para validar la ubicación que le mandan, no para adivinarla.

export const ESTADOS_CONOCIDOS = ['BORRADOR', 'SOLICITADA', 'EN_TRANSITO', 'RECIBIDA', 'PARCIAL', 'ANULADA'];

const toNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Ubicaciones posibles de las unidades de una línea, en orden
 * ORIGEN → TRANSITO → DESTINO. Vacío para ANULADA y estados desconocidos.
 */
export function ubicacionesPosibles(estado, { cantidad_enviada, cantidad_despachada, cantidad_recibida } = {}) {
  if (!ESTADOS_CONOCIDOS.includes(estado) || estado === 'ANULADA') return [];

  // Antes de emitir no salió nada, sin importar lo que digan los contadores.
  if (estado === 'BORRADOR' || estado === 'SOLICITADA') return ['ORIGEN'];

  const enviada    = toNum(cantidad_enviada);
  const despachada = toNum(cantidad_despachada);
  const recibida   = toNum(cantidad_recibida);

  const ubicaciones = [];
  if (despachada < enviada)  ubicaciones.push('ORIGEN');    // todavía sin despachar
  if (despachada > recibida) ubicaciones.push('TRANSITO');  // despachado y sin llegar
  if (recibida > 0)          ubicaciones.push('DESTINO');   // ya llegó
  return ubicaciones;
}

/**
 * Si en esa ubicación se puede elegir una serie ya existente. En TRANSITO no:
 * el estado EN_TRANSITO sólo nace de una transferencia, así que no hay series
 * en tránsito libres para elegir — a una unidad despachada sin serie sólo se le
 * puede escribir una nueva.
 */
export function permiteElegirExistente(ubicacion) {
  return ubicacion !== 'TRANSITO';
}

/**
 * Cuántas unidades de la línea pueden tener serie en esa ubicación. El cupo de
 * la línea entera (cantidad_enviada) no alcanza: una línea de 3 despachada
 * entera y recibida a medias tiene 1 sola unidad viajando, y si deja cargar 3
 * series en TRANSITO, al recibirse la transferencia dos quedan EN_TRANSITO
 * para siempre (recibir y anular rechazan una RECIBIDA). Cada ubicación cuenta
 * contra lo que físicamente hay ahí.
 */
export function cupoPorUbicacion(estado, ubicacion, { cantidad_enviada, cantidad_despachada, cantidad_recibida } = {}) {
  if (!ubicacionesPosibles(estado, { cantidad_enviada, cantidad_despachada, cantidad_recibida }).includes(ubicacion)) return 0;

  const enviada    = toNum(cantidad_enviada);
  const despachada = toNum(cantidad_despachada);
  const recibida   = toNum(cantidad_recibida);

  // En BORRADOR/SOLICITADA los contadores de despacho todavía no significan
  // nada: ubicacionesPosibles ya devolvió sólo ORIGEN, y el cupo es lo pedido.
  if (estado === 'BORRADOR' || estado === 'SOLICITADA') return Math.max(0, enviada);

  if (ubicacion === 'ORIGEN')   return Math.max(0, enviada - despachada);
  if (ubicacion === 'TRANSITO') return Math.max(0, despachada - recibida);
  if (ubicacion === 'DESTINO')  return Math.max(0, recibida);
  return 0;
}
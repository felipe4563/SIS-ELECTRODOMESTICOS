// ── seriesVenta.js ─────────────────────────────────────────────────────────
// Helpers puros del camino "números de serie en una venta". Sin acceso a la
// base y sin dependencias: lo que toca la base vive en models/productoSeries.js
// y en el controlador.

const LARGO_MAXIMO = 100; // compra_detalle_series.numero_serie es varchar(100)

// Limpia la lista de números que el usuario escribió a mano en una línea.
// Devuelve { ok, numeros }: con ok:false el llamador responde 400 y no inserta
// nada — nunca "lo que se pudo".
//
// El duplicado se compara sin distinguir mayúsculas a propósito: el collation
// de la base es insensible, así que 'sn-001' y 'SN-001' chocarían igual contra
// el UNIQUE (id_producto, numero_serie). Detectarlo acá da un 400 con un
// mensaje entendible en vez de un ER_DUP_ENTRY a mitad de la transacción.
function normalizarSeriesEscritas(valor) {
  if (valor === undefined || valor === null) return { ok: true, numeros: [] };
  if (!Array.isArray(valor)) return { ok: false, numeros: [] };

  const numeros = [];
  for (const bruto of valor) {
    if (typeof bruto !== 'string') return { ok: false, numeros: [] };
    const limpio = bruto.trim();
    if (!limpio) continue;                              // una casilla vacía no es un error
    if (limpio.length > LARGO_MAXIMO) return { ok: false, numeros: [] };
    numeros.push(limpio);
  }

  const vistos = new Set(numeros.map(n => n.toLowerCase()));
  if (vistos.size !== numeros.length) return { ok: false, numeros: [] };

  return { ok: true, numeros };
}

// El texto que se guarda en venta_detalle.numero_serie, que es lo que se
// imprime en la factura, el PDF y la térmica. Con varias unidades colgadas de
// la misma fila, es la lista separada por coma.
function textoDeSeries(numeros) {
  if (!numeros || !numeros.length) return null;
  return numeros.join(', ');
}

// Cuántas series más admite una línea: su cantidad menos las que ya tiene.
// La cantidad es DECIMAL en la base, así que puede llegar como '2.00'.
function cupoDeLinea(cantidad, yaEnganchadas) {
  const total = Math.floor(Number(cantidad) || 0);
  return Math.max(0, total - (Number(yaEnganchadas) || 0));
}

module.exports = { normalizarSeriesEscritas, textoDeSeries, cupoDeLinea };

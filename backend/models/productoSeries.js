// ── productoSeries.js ──────────────────────────────────────────────────────
// Módulo de queries compartido sobre `compra_detalle_series`, la tabla que
// actúa como unidad central de trazabilidad de números de serie: cada fila
// es una unidad física individual que atraviesa estados (EN_STOCK →
// EN_TRANSITO → EN_STOCK / VENDIDA) a medida que se compra, transfiere entre
// depósitos o vende.
//
// Ninguna función de este módulo abre ni cierra su propia transacción:
// reciben `db` (la conexión/pool mysql2 ya usada en el resto del proyecto,
// vía `db.promise()`) y se ejecutan dentro de la transacción del llamador.

// Lista las series EN_STOCK de un producto en un depósito determinado
// (p.ej. para ofrecerlas como origen de una transferencia o venta).
// Excluye las que estén reservadas por una transferencia todavía activa
// (id_transferencia_detalle apuntando a una transferencia que no esté
// ANULADA ni RECIBIDA): es el mismo guard que aplican
// asociarSeriesATransferencia y marcarVendidaValidada al elegirlas, así que
// ofrecerlas solo llevaba a un 409 seguro.
// `excluirTransferencia` (opcional, id_transferencia): las series reservadas
// por ESA transferencia sí se listan, para que su propio modo edición pueda
// mostrar (y conservar) las que ya tenía elegidas.
// `incluirReservadas` (opcional): no aplica el filtro de reserva. Lo usa solo
// el panel de backfill del detalle de producto, que compara la cantidad de
// series EN_STOCK contra el stock físico del depósito (que todavía incluye
// las unidades reservadas por una transferencia no enviada): si las
// excluyera, mostraría "faltan series" falsos e invitaría a cargar a mano
// un número que ya existe (DUPLICADO).
// `sinEnganche` (opcional): excluye TODA serie que ya cuelgue de otra línea de
// transferencia, incluso una ANULADA o RECIBIDA. Lo usa el modal de una
// transferencia ya emitida: como en ese modo se listan las series EN_STOCK del
// depósito de DESTINO, el relajo de 'RECIBIDA' ofrecería justamente las
// unidades que llegaron ahí por otras transferencias ya cerradas, y
// engancharlas las borraría del detalle de aquel documento
// (compra_detalle_series tiene una sola FK de transferencia).
async function listarDisponibles(db, { id_producto, id_deposito, excluirTransferencia = null, incluirReservadas = false, sinEnganche = false }) {
  let filtroReserva = '';
  let params = [id_producto, id_deposito];
  if (sinEnganche) {
    filtroReserva = `
       AND (cds.id_transferencia_detalle IS NULL OR t2.id_transferencia = ?)`;
    params = [id_producto, id_deposito, excluirTransferencia];
  } else if (!incluirReservadas) {
    filtroReserva = `
       AND (cds.id_transferencia_detalle IS NULL
            OR t2.estado IN ('ANULADA', 'RECIBIDA')
            OR t2.id_transferencia = ?)`;
    params = [id_producto, id_deposito, excluirTransferencia];
  }
  const [rows] = await db.promise().query(
    `SELECT cds.id_serie, cds.numero_serie, cds.imagen_url
     FROM compra_detalle_series cds
     LEFT JOIN transferencia_detalle td ON td.id_detalle = cds.id_transferencia_detalle
     LEFT JOIN transferencias t2 ON t2.id_transferencia = td.id_transferencia
     WHERE cds.id_producto = ? AND cds.id_deposito_actual = ? AND cds.estado = 'EN_STOCK'${filtroReserva}
     ORDER BY cds.id_serie`,
    params
  );
  return rows;
}

// Alta manual de una unidad (p.ej. backfill de inventario existente, sin
// compra asociada). Queda EN_STOCK en el depósito indicado.
async function cargarManual(db, { id_producto, id_deposito, numero_serie, imagen_url, id_usuario }) {
  try {
    const [r] = await db.promise().query(
      `INSERT INTO compra_detalle_series
         (id_detalle, id_producto, numero_serie, imagen_url, id_deposito_actual, estado, origen, id_usuario)
       VALUES (NULL, ?, ?, ?, ?, 'EN_STOCK', 'MANUAL', ?)`,
      [id_producto, numero_serie, imagen_url || null, id_deposito, id_usuario]
    );
    return { id_serie: r.insertId };
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw new Error('DUPLICADO');
    throw err;
  }
}

// Marca las unidades como EN_TRANSITO (salida hacia otro depósito por
// transferencia). Exige que todas estuvieran EN_STOCK Y en el depósito de
// origen esperado (id_deposito_origen) en una sola query atómica: esto
// cierra la ventana de carrera donde dos transferencias eligen la misma
// serie antes de que ninguna la envíe — si una ya la recibió en otro
// depósito (volvió a EN_STOCK ahí), la condición de id_deposito_actual hace
// que el UPDATE no la toque, y el chequeo de affectedRows abajo lo detecta.
// Si alguna fila no cumple ambas condiciones (o no existe), no se actualiza
// nada para esa fila y se lanza SERIE_NO_DISPONIBLE para que el llamador
// revierta la transacción completa.
// `id_transferencia_detalle` se acepta por compatibilidad de firma con el
// llamador (Task 4 lo necesitará para su propio registro), pero esta
// función no lo persiste: la columna que lo guardaría no existe todavía en
// compra_detalle_series (llega en una migración de Task 4).
async function moverATransito(db, idsSerie, { id_transferencia_detalle, id_deposito_origen } = {}) {
  if (!idsSerie || !idsSerie.length) return;
  const [r] = await db.promise().query(
    `UPDATE compra_detalle_series
     SET estado = 'EN_TRANSITO'
     WHERE id_serie IN (?) AND estado = 'EN_STOCK' AND id_deposito_actual = ?`,
    [idsSerie, id_deposito_origen]
  );
  if (r.affectedRows !== idsSerie.length) throw new Error('SERIE_NO_DISPONIBLE');
}

// Confirma la recepción de unidades EN_TRANSITO en el depósito destino:
// vuelven a EN_STOCK, ya ubicadas en el nuevo depósito.
async function confirmarRecepcion(db, idsSerie, { id_deposito_destino }) {
  if (!idsSerie || !idsSerie.length) return;
  const [r] = await db.promise().query(
    `UPDATE compra_detalle_series
     SET estado = 'EN_STOCK', id_deposito_actual = ?
     WHERE id_serie IN (?) AND estado = 'EN_TRANSITO'`,
    [id_deposito_destino, idsSerie]
  );
  if (r.affectedRows !== idsSerie.length) throw new Error('SERIE_NO_DISPONIBLE');
}

// Anula una transferencia antes de que llegue a destino: las unidades
// EN_TRANSITO vuelven a EN_STOCK en su depósito de origen original.
async function revertirATransito(db, idsSerie, { id_deposito_origen }) {
  if (!idsSerie || !idsSerie.length) return;
  const [r] = await db.promise().query(
    `UPDATE compra_detalle_series
     SET estado = 'EN_STOCK', id_deposito_actual = ?
     WHERE id_serie IN (?) AND estado = 'EN_TRANSITO'`,
    [id_deposito_origen, idsSerie]
  );
  if (r.affectedRows !== idsSerie.length) throw new Error('SERIE_NO_DISPONIBLE');
}

// Marca unidades como vendidas: dejan de estar en cualquier depósito y
// quedan ligadas a la línea de venta que las vendió.
async function marcarVendida(db, idsSerie, { id_venta_detalle }) {
  if (!idsSerie || !idsSerie.length) return;
  const [r] = await db.promise().query(
    `UPDATE compra_detalle_series
     SET estado = 'VENDIDA', id_deposito_actual = NULL, id_venta_detalle = ?
     WHERE id_serie IN (?) AND estado = 'EN_STOCK'`,
    [id_venta_detalle, idsSerie]
  );
  if (r.affectedRows !== idsSerie.length) throw new Error('SERIE_NO_DISPONIBLE');
}

// Revierte una venta (total o parcialmente, al anularla o al editar un
// borrador que ya tenía series asociadas antes de recrear sus líneas): las
// unidades VENDIDA vuelven a EN_STOCK en el depósito indicado, liberadas de
// la línea de venta que las vendió. Simétrico a revertirATransito pero
// partiendo de VENDIDA en vez de EN_TRANSITO.
async function revertirVenta(db, idsSerie, { id_deposito_destino }) {
  if (!idsSerie || !idsSerie.length) return;
  const [r] = await db.promise().query(
    `UPDATE compra_detalle_series
     SET estado = 'EN_STOCK', id_deposito_actual = ?, id_venta_detalle = NULL
     WHERE id_serie IN (?) AND estado = 'VENDIDA'`,
    [id_deposito_destino, idsSerie]
  );
  if (r.affectedRows !== idsSerie.length) throw new Error('SERIE_NO_DISPONIBLE');
}

// Engancha UNA serie a una línea de transferencia, en cualquier estado del
// documento menos ANULADA. A diferencia de asociarSeriesATransferencia (que
// sólo sirve en BORRADOR, donde la unidad está EN_STOCK en el origen), acá el
// llamador dice en qué estado y en qué depósito tiene que estar la unidad,
// porque eso cambia según dónde está en el viaje: ver utils/seriesUbicacion.js.
//
// Mismo criterio que su hermana: toda la elegibilidad se valida dentro del
// propio UPDATE y se confirma con affectedRows, para que dos pedidos
// simultáneos no puedan quedarse los dos con la misma serie. La condición del
// LEFT JOIN es la que evita robarle la serie a otra transferencia todavía
// activa.
async function engancharATransferencia(conn, { idSerie, idDetalle, idProducto, idDeposito, estadoSerie }) {
  const [r] = await conn.query(
    `UPDATE compra_detalle_series cds
     LEFT JOIN transferencia_detalle td ON td.id_detalle = cds.id_transferencia_detalle
     LEFT JOIN transferencias t2 ON t2.id_transferencia = td.id_transferencia
     SET cds.id_transferencia_detalle = ?
     WHERE cds.id_serie = ?
       AND cds.id_producto = ?
       AND cds.id_deposito_actual = ?
       AND cds.estado = ?
       AND (cds.id_transferencia_detalle IS NULL
            OR cds.id_transferencia_detalle = ?
            OR t2.estado IN ('ANULADA', 'RECIBIDA'))`,
    [idDetalle, idSerie, idProducto, idDeposito, estadoSerie, idDetalle]
  );
  if (r.affectedRows !== 1) throw new Error('SERIE_NO_DISPONIBLE');
}

// Resuelve un número de serie ESCRITO A MANO en una venta a una unidad
// concreta del inventario, creándola si no existía.
//
// El caso común en el mostrador es que el vendedor tipee en vez de buscar en
// la lista, y que esa unidad ya esté cargada y en stock justo acá: rechazarlo
// lo obligaría a cerrar el campo e ir a la lista para lograr exactamente lo
// mismo. Así que si el número ya existe para ese producto, en vez de fallar se
// mira dónde está la unidad y se engancha la que corresponde.
//
// Lanza un Error cuyo `message` el controlador traduce a un 400 con texto
// propio para cada caso: una unidad que está en otro depósito no es la que el
// vendedor tiene delante, y una ya vendida además delata un doble conteo.
//
// No abre transacción: corre dentro de la del llamador, igual que el resto del
// módulo. El `conn` que recibe es la conexión cruda de la transacción.
async function resolverSerieEscrita(conn, { id_producto, id_deposito, numero_serie, id_usuario }) {
  try {
    const [r] = await conn.query(
      `INSERT INTO compra_detalle_series
         (id_detalle, id_producto, numero_serie, imagen_url, id_deposito_actual, estado, origen, id_usuario)
       VALUES (NULL, ?, ?, NULL, ?, 'EN_STOCK', 'MANUAL', ?)`,
      [id_producto, numero_serie, id_deposito, id_usuario]
    );
    return { id_serie: r.insertId, creada: true };
  } catch (err) {
    if (err.code !== 'ER_DUP_ENTRY') throw err;
  }

  // Ya existe para este producto: ver si es la que el vendedor tiene delante.
  const [[fila]] = await conn.query(
    `SELECT cds.id_serie, cds.estado, cds.id_deposito_actual,
            t2.estado AS estado_transferencia, v.numero AS venta_numero
     FROM compra_detalle_series cds
     LEFT JOIN transferencia_detalle td ON td.id_detalle = cds.id_transferencia_detalle
     LEFT JOIN transferencias       t2 ON t2.id_transferencia = td.id_transferencia
     LEFT JOIN venta_detalle        vd ON vd.id_detalle = cds.id_venta_detalle
     LEFT JOIN ventas                v ON v.id_venta = vd.id_venta
     WHERE cds.id_producto = ? AND cds.numero_serie = ?`,
    [id_producto, numero_serie]
  );
  if (!fila) throw new Error('SERIE_NO_DISPONIBLE'); // carrera: la borraron entre el INSERT y esto

  if (fila.estado === 'VENDIDA')     { const e = new Error('SERIE_YA_VENDIDA');       e.venta = fila.venta_numero; throw e; }
  if (fila.estado === 'EN_TRANSITO') throw new Error('SERIE_EN_TRANSITO');
  if (Number(fila.id_deposito_actual) !== Number(id_deposito)) throw new Error('SERIE_EN_OTRO_DEPOSITO');
  // Reservada por una transferencia todavía viva: no está libre para vender.
  if (fila.estado_transferencia && !['ANULADA', 'RECIBIDA'].includes(fila.estado_transferencia)) {
    throw new Error('SERIE_EN_TRANSITO');
  }

  return { id_serie: fila.id_serie, creada: false };
}

// Busca unidades por número de serie, sin filtrar por sucursal ni depósito:
// alguien que trae un aparato a reparar no sabe de qué sucursal salió, y el
// número es único por unidad. Primero intenta el número exacto; sólo si no
// hay ninguna coincidencia exacta cae al "contiene" (con los comodines del
// LIKE escapados, para que buscar '%' no devuelva todo el inventario).
//
// El mismo número puede aparecer en dos productos distintos (nada lo impide:
// el índice no es único), así que siempre devuelve una lista.
async function buscarPorNumero(db, { numero, limite = 20 }) {
  const campos = `
    cds.id_serie, cds.numero_serie, cds.estado, cds.imagen_url,
    p.id_producto, p.producto, p.codigo_interno, p.modelo, p.color,
    m.nombre AS marca,
    dep.id_deposito, dep.nombre AS deposito,
    t.numero AS transf_numero, t.estado AS transf_estado,
    dori.nombre AS transf_origen, ddes.nombre AS transf_destino,
    v.id_venta, v.numero AS venta_numero, v.fecha AS venta_fecha, v.total AS venta_total,
    v.estado AS venta_estado, v.id_sucursal AS venta_sucursal, v.id_vendedor AS venta_vendedor,
    TRIM(CONCAT(COALESCE(c.razon_social, ''), ' ',
                COALESCE(c.nombres, ''), ' ', COALESCE(c.apellidos, ''))) AS cliente,
    TRIM(CONCAT(COALESCE(u.nombres, ''), ' ', COALESCE(u.apellidos, ''))) AS vendedor,
    (SELECT dv.estado FROM devoluciones_venta dv
      WHERE dv.id_venta = v.id_venta AND dv.estado IN ('APROBADA', 'PENDIENTE')
      ORDER BY FIELD(dv.estado, 'APROBADA', 'PENDIENTE') LIMIT 1) AS devolucion`;

  const desde = `
    FROM compra_detalle_series cds
    JOIN productos p            ON p.id_producto = cds.id_producto
    LEFT JOIN marcas m          ON m.id_marca = p.id_marca
    LEFT JOIN depositos dep     ON dep.id_deposito = cds.id_deposito_actual
    LEFT JOIN transferencia_detalle td ON td.id_detalle = cds.id_transferencia_detalle
    LEFT JOIN transferencias t  ON t.id_transferencia = td.id_transferencia
    LEFT JOIN depositos dori    ON dori.id_deposito = t.id_deposito_origen
    LEFT JOIN depositos ddes    ON ddes.id_deposito = t.id_deposito_destino
    LEFT JOIN venta_detalle vd  ON vd.id_detalle = cds.id_venta_detalle
    LEFT JOIN ventas v          ON v.id_venta = vd.id_venta
    LEFT JOIN clientes c        ON c.id_cliente = v.id_cliente
    LEFT JOIN usuarios u        ON u.id_usuario = v.id_vendedor`;

  const [exactas] = await db.promise().query(
    `SELECT ${campos} ${desde} WHERE cds.numero_serie = ? ORDER BY cds.id_serie LIMIT ?`,
    [numero, limite]
  );
  if (exactas.length) return { exacto: true, filas: exactas };

  const patron = `%${numero.replace(/[\\%_]/g, c => `\\${c}`)}%`;
  const [parecidas] = await db.promise().query(
    `SELECT ${campos} ${desde} WHERE cds.numero_serie LIKE ? ESCAPE '\\\\'
      ORDER BY cds.numero_serie, cds.id_serie LIMIT ?`,
    [patron, limite]
  );
  return { exacto: false, filas: parecidas };
}


module.exports = {
  listarDisponibles,
  cargarManual,
  resolverSerieEscrita,
  engancharATransferencia,
  moverATransito,
  confirmarRecepcion,
  revertirATransito,
  marcarVendida,
  revertirVenta,
  buscarPorNumero,
};

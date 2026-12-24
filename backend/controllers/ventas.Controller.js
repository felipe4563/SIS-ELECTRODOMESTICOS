const db    = require('../config/db');
const { hoyLocal, fechaEnDiasLocal, soloFechaLocal } = require('../utils/fechaLocal');
const productoSeries = require('../models/productoSeries');
const { normalizarSeriesEscritas, textoDeSeries, cupoDeLinea } = require('../utils/seriesVenta');

// Traduce los errores de productoSeries.resolverSerieEscrita a un mensaje que
// le sirva a quien está vendiendo. Devuelve null si el error no es de éstos.
function mensajeDeSerieEscrita(err) {
  const n = err.numero ?? '';
  if (err.message === 'SERIE_EN_OTRO_DEPOSITO') return `La serie ${n} existe, pero está en otro depósito: ese aparato no está acá`;
  if (err.message === 'SERIE_EN_TRANSITO')      return `La serie ${n} está viajando en una transferencia`;
  if (err.message === 'SERIE_YA_VENDIDA')       return `La serie ${n} ya figura vendida${err.venta ? ` en la venta ${err.venta}` : ''}`;
  return null;
}
const getIp = req => req.ip || req.socket?.remoteAddress || null;

// Igual que auditLog pero guardando lo que había antes: se usa cuando un
// dato cargado a mano se pisa, para que no desaparezca sin rastro.
const auditLogConPrevio = (userId, tabla, id, accion, ip, antes) =>
  db.promise().query(
    `INSERT INTO auditoria (id_usuario, tabla, id_registro, accion, ip_origen, datos_antes) VALUES (?,?,?,?,?,?)`,
    [userId, tabla, String(id), accion, ip, JSON.stringify(antes)]
  ).catch(e => console.error('[auditLog]', accion, tabla, e.message));

const auditLog = (userId, tabla, id, accion, ip) =>
  db.promise().query(
    `INSERT INTO auditoria (id_usuario, tabla, id_registro, accion, ip_origen) VALUES (?,?,?,?,?)`,
    [userId, tabla, String(id), accion, ip]
  ).catch(e => console.error('[auditLog]', accion, tabla, e.message));

// Adaptador para que las funciones de productoSeries.js (que esperan un
// objeto con `.promise().query(...)`, el shape del pool mysql2) puedan
// correr dentro de la MISMA transacción que el resto de la operación,
// usando una conexión ya tomada de `db.promise().getConnection()` (que no
// expone `.promise()` porque ya está en modo promesa). Mismo patrón que
// inventarioOps.Controller.js.
const dbTx = conn => ({ promise: () => conn });

// Error con código HTTP explícito, para poder usar un único catch que
// haga rollback + libere la conexión sin repetir esa lógica en cada
// validación dentro de una transacción. Mismo patrón que
// inventarioOps.Controller.js.
class ApiError extends Error {
  constructor(status, mensaje) {
    super(mensaje);
    this.status = status;
    this.mensaje = mensaje;
  }
}

// Guarda contra la que ya tropezamos en inventarioOps.Controller.js
// (asociarSeriesATransferencia, Task 4): productoSeries.marcarVendida solo
// valida estado='EN_STOCK', así que por sí sola deja vender una serie de
// OTRO producto, de OTRO depósito (sin relación con el depósito de esta
// venta), o una que esté reservada por una transferencia todavía activa
// (id_transferencia_detalle apuntando a una transferencia que no esté
// ANULADA ni RECIBIDA). Esta función hace el guard + el marcado VENDIDA en
// una sola UPDATE atómica (mismo patrón que asociarSeriesATransferencia):
// si la fila no cumple TODAS las condiciones, affectedRows queda en 0 y se
// lanza SERIE_NO_DISPONIBLE para que el llamador revierta la transacción
// completa.
async function marcarVendidaValidada(conn, { idSerie, idProducto, idDeposito, idVentaDetalle }) {
  const [r] = await conn.query(
    `UPDATE compra_detalle_series cds
     LEFT JOIN transferencia_detalle td ON td.id_detalle = cds.id_transferencia_detalle
     LEFT JOIN transferencias t2 ON t2.id_transferencia = td.id_transferencia
     SET cds.estado = 'VENDIDA', cds.id_deposito_actual = NULL, cds.id_venta_detalle = ?
     WHERE cds.id_serie = ? AND cds.estado = 'EN_STOCK'
       AND cds.id_producto = ? AND cds.id_deposito_actual = ?
       AND (cds.id_transferencia_detalle IS NULL OR t2.estado IN ('ANULADA', 'RECIBIDA'))`,
    [idVentaDetalle, idSerie, idProducto, idDeposito]
  );
  if (r.affectedRows !== 1) throw new Error('SERIE_NO_DISPONIBLE');
}

// Inserta una fila de venta_detalle y, si se indicó id_serie, marca esa
// unidad como vendida dentro de la MISMA transacción (conn), validando que
// sea realmente del producto y depósito de esta línea (marcarVendidaValidada
// arriba): si la serie ya no está disponible o no corresponde
// (SERIE_NO_DISPONIBLE), la excepción se propaga y el catch del llamador
// revierte toda la operación, incluida esta fila recién insertada.
async function insertarDetalleVenta(conn, {
  id_venta, id_producto, id_deposito, cantidad, precio_unitario, precio_base,
  descuento_porc, impuesto_porc, costo_unitario, bono_vendedor, comision_monto,
  id_combo, observacion, numero_serie, id_serie,
}) {
  const base = Number(cantidad) * Number(precio_unitario);
  const desc = base * (Number(descuento_porc ?? 0) / 100);
  const imp  = (base - desc) * (Number(impuesto_porc ?? 0) / 100);
  const subtotalItem = +(base - desc + imp).toFixed(2);

  const [ins] = await conn.query(
    `INSERT INTO venta_detalle (id_venta, id_producto, cantidad, precio_unitario, precio_base,
      descuento_porc, descuento_monto, impuesto_porc, subtotal, costo_unitario, bono_vendedor, comision_monto, id_combo, observacion, numero_serie)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [id_venta, id_producto, cantidad, precio_unitario, precio_base,
      descuento_porc ?? 0, +desc.toFixed(2), impuesto_porc ?? 0, subtotalItem, costo_unitario, bono_vendedor, comision_monto,
      id_combo ?? null, observacion ?? null, numero_serie || null]
  );
  const id_detalle = ins.insertId;

  if (id_serie) {
    await marcarVendidaValidada(conn, { idSerie: id_serie, idProducto: id_producto, idDeposito: id_deposito, idVentaDetalle: id_detalle });
  }

  return { id_detalle, numero_serie: numero_serie || null };
}

// Inserta una línea del carrito como una o varias filas de venta_detalle,
// según si el usuario eligió números de serie específicos (it.series,
// array de id_serie) para parte o toda la cantidad:
//  - Sin series elegidas: comportamiento actual, una sola fila.
//  - Con series elegidas: una fila cantidad=1 por cada id_serie (con el
//    numero_serie real tomado de compra_detalle_series, no del input del
//    usuario, y marcada VENDIDA de inmediato) más, si sobra cantidad sin
//    asignar a una serie (item.cantidad > series.length), una fila final
//    con esa cantidad restante y numero_serie=NULL.
// El precio unitario, descuento% e impuesto% se replican sin cambios en
// cada fila resultante; bono_vendedor y comision_monto (ambos calculados
// por el llamador para la línea completa, no por unidad) se prorratean
// según la cantidad de cada fila para no inflar sus totales al dividir la
// línea.
async function insertarLineaVentaConSeries(conn, { id_venta, id_deposito, it, precio_base, costo_unitario, bono_vendedor, comision_monto, id_usuario }) {
  const idsSerie = Array.isArray(it.series) ? it.series.filter(v => v != null) : [];
  const cantidadTotal = Number(it.cantidad);

  // Números escritos a mano: se resuelven a unidades del inventario (creando
  // la que no existía) y de ahí en más son ids como cualquier otro, así que el
  // partido de línea y el prorrateo de abajo no cambian. Va dentro de la
  // transacción de la venta: si la venta falla, la unidad creada se va con ella.
  for (const numero of (it.series_nuevas ?? [])) {
    let id_serie;
    try {
      ({ id_serie } = await productoSeries.resolverSerieEscrita(conn, {
        id_producto: it.id_producto, id_deposito, numero_serie: numero, id_usuario,
      }));
    } catch (err) {
      err.numero = numero; // el catch del llamador lo usa para nombrarlo en el mensaje
      throw err;
    }
    if (idsSerie.includes(id_serie)) {
      const e = new Error('SERIE_REPETIDA_EN_LINEA'); e.numero = numero; throw e;
    }
    idsSerie.push(id_serie);
  }

  if (!idsSerie.length) {
    const fila = await insertarDetalleVenta(conn, {
      id_venta, id_producto: it.id_producto, id_deposito, cantidad: it.cantidad, precio_unitario: it.precio_unitario,
      precio_base, descuento_porc: it.descuento_porc, impuesto_porc: it.impuesto_porc,
      costo_unitario, bono_vendedor, comision_monto,
      id_combo: it.id_combo, observacion: it.observacion, numero_serie: it.numero_serie?.trim() || null,
    });
    return [fila];
  }

  const [seriesRows] = await conn.query(
    `SELECT id_serie, numero_serie FROM compra_detalle_series WHERE id_serie IN (?)`,
    [idsSerie]
  );
  const numeroPorSerie = new Map(seriesRows.map(r => [r.id_serie, r.numero_serie]));

  const prorratear = valor => cantidadTotal > 0 ? +((Number(valor) || 0) * (1 / cantidadTotal)).toFixed(2) : 0;

  const filas = [];
  for (const idSerie of idsSerie) {
    const fila = await insertarDetalleVenta(conn, {
      id_venta, id_producto: it.id_producto, id_deposito, cantidad: 1, precio_unitario: it.precio_unitario,
      precio_base, descuento_porc: it.descuento_porc, impuesto_porc: it.impuesto_porc,
      costo_unitario, bono_vendedor: prorratear(bono_vendedor), comision_monto: prorratear(comision_monto),
      id_combo: it.id_combo, observacion: it.observacion,
      numero_serie: numeroPorSerie.get(idSerie) ?? null, id_serie: idSerie,
    });
    filas.push(fila);
  }

  const restante = cantidadTotal - idsSerie.length;
  if (restante > 0) {
    const fila = await insertarDetalleVenta(conn, {
      id_venta, id_producto: it.id_producto, id_deposito, cantidad: restante, precio_unitario: it.precio_unitario,
      precio_base, descuento_porc: it.descuento_porc, impuesto_porc: it.impuesto_porc,
      costo_unitario,
      bono_vendedor: +((Number(bono_vendedor) || 0) * (restante / cantidadTotal)).toFixed(2),
      comision_monto: +((Number(comision_monto) || 0) * (restante / cantidadTotal)).toFixed(2),
      id_combo: it.id_combo, observacion: it.observacion, numero_serie: null,
    });
    filas.push(fila);
  }

  return filas;
}

// Normaliza el array `series` que puede venir del body de un item del
// carrito: ids a Number, rechaza cualquier valor que no sea un entero
// positivo válido y rechaza duplicados dentro del mismo pedido (ambos casos
// devuelven ok:false para que el llamador responda 400 en vez de seguir
// silenciosamente). Sin esto, un id mandado como string (ej. "3") no
// matchea las claves numéricas del Map de numero_serie en
// insertarLineaVentaConSeries: la serie se marca vendida pero la fila queda
// con numero_serie=NULL, perdiendo el dato en la factura sin ningún error.
function normalizarIdsSerie(series) {
  if (series === undefined || series === null) return { ok: true, ids: [] };
  if (!Array.isArray(series)) return { ok: false, ids: [] };
  const ids = [];
  for (const s of series) {
    const n = Number(s);
    if (!Number.isInteger(n) || n <= 0) return { ok: false, ids: [] };
    ids.push(n);
  }
  if (new Set(ids).size !== ids.length) return { ok: false, ids: [] };
  return { ok: true, ids };
}

// ── Helpers ───────────────────────────────────────────────────────────────────

async function generarNumero(prefijo, tabla) {
  const hoy = new Date();
  const ym  = `${hoy.getFullYear()}${String(hoy.getMonth() + 1).padStart(2, '0')}`;
  const [[{ cnt }]] = await db.promise().query(
    `SELECT COUNT(*) AS cnt FROM ${tabla} WHERE numero LIKE ?`, [`${prefijo}-${ym}-%`]
  );
  // Buscar el primer número no usado para reducir colisiones bajo carga concurrente
  let seq = Number(cnt) + 1;
  for (let i = 0; i < 20; i++, seq++) {
    const candidato = `${prefijo}-${ym}-${String(seq).padStart(4, '0')}`;
    const [[{ n }]] = await db.promise().query(
      `SELECT COUNT(*) AS n FROM ${tabla} WHERE numero = ?`, [candidato]
    );
    if (n === 0) return candidato;
  }
  throw new Error(`No se pudo generar número único para ${tabla}`);
}

async function tipoMov(codigo) {
  const [[tm]] = await db.promise().query(
    `SELECT id_tipo_movimiento FROM tipos_movimiento WHERE codigo = ?`, [codigo]
  );
  return tm ?? null;
}

// Cierra la cuota tocada al monto efectivamente pagado y traslada la diferencia
// (a favor o en contra) a la siguiente cuota pendiente. Si no hay siguiente y
// quedó saldo por cobrar, genera una cuota nueva con el mismo intervalo de días
// que las cuotas anteriores. Misma lógica que cascadaCuota en compras.Controller.js.
async function cascadaCuotaVenta(id_cuota, montoPagoNuevo) {
  const [[cuota]] = await db.promise().query(
    `SELECT id_cuota, id_venta, numero_cuota, monto, monto_pagado FROM venta_cuotas WHERE id_cuota = ?`,
    [id_cuota]
  );
  if (!cuota) return;

  const pagadoAcumulado = +(Number(cuota.monto_pagado) + montoPagoNuevo).toFixed(2);
  let diferencia        = +(pagadoAcumulado - Number(cuota.monto)).toFixed(2);

  // Si pagó de menos, la cuota tocada se achica al monto realmente recibido
  // (el faltante se traslada a la siguiente). Si pagó igual o de más, conserva
  // su monto original -queda completamente cubierta- y el excedente se
  // traslada intacto; inflarla al monto pagado lo contaría dos veces al
  // cascadear (una vez acá, otra vez al cubrir la siguiente cuota).
  const montoCuotaTocada = diferencia < 0 ? pagadoAcumulado : Number(cuota.monto);
  await db.promise().query(
    `UPDATE venta_cuotas SET monto = ?, monto_pagado = ?, estado = 'PAGADA' WHERE id_cuota = ?`,
    [montoCuotaTocada, montoCuotaTocada, id_cuota]
  );

  if (diferencia === 0) return;

  let numeroActual = cuota.numero_cuota;

  // Excedente (pagó de más): sigue cubriendo cuotas completas hasta agotarlo,
  // no se detiene en la primera siguiente si esta no alcanza a absorberlo todo.
  while (diferencia > 0) {
    const [[siguiente]] = await db.promise().query(
      `SELECT id_cuota, numero_cuota, monto FROM venta_cuotas
       WHERE id_venta = ? AND numero_cuota > ? AND estado != 'PAGADA'
       ORDER BY numero_cuota ASC LIMIT 1`,
      [cuota.id_venta, numeroActual]
    );
    if (!siguiente) return; // no hay más cuotas (el pago ya no puede superar el saldo total, validado antes)

    if (diferencia >= Number(siguiente.monto)) {
      diferencia = +(diferencia - Number(siguiente.monto)).toFixed(2);
      await db.promise().query(
        `UPDATE venta_cuotas SET monto_pagado = monto, estado = 'PAGADA' WHERE id_cuota = ?`,
        [siguiente.id_cuota]
      );
      numeroActual = siguiente.numero_cuota;
      continue;
    }

    const nuevoMonto = +(Number(siguiente.monto) - diferencia).toFixed(2);
    await db.promise().query(`UPDATE venta_cuotas SET monto = ? WHERE id_cuota = ?`, [nuevoMonto, siguiente.id_cuota]);
    return;
  }

  if (diferencia === 0) return;

  // Faltante (pagó de menos): se traslada solo a la siguiente cuota pendiente.
  const [[siguiente]] = await db.promise().query(
    `SELECT id_cuota, monto FROM venta_cuotas
     WHERE id_venta = ? AND numero_cuota > ? AND estado != 'PAGADA'
     ORDER BY numero_cuota ASC LIMIT 1`,
    [cuota.id_venta, numeroActual]
  );

  if (siguiente) {
    const nuevoMonto = +(Number(siguiente.monto) - diferencia).toFixed(2);
    await db.promise().query(`UPDATE venta_cuotas SET monto = ? WHERE id_cuota = ?`, [nuevoMonto, siguiente.id_cuota]);
    return;
  }

  // No hay siguiente cuota (era la última) y quedó saldo por cobrar: se genera una nueva.
  const [cuotasPrevias] = await db.promise().query(
    `SELECT numero_cuota, fecha_vencimiento FROM venta_cuotas WHERE id_venta = ? ORDER BY numero_cuota DESC LIMIT 2`,
    [cuota.id_venta]
  );
  const ultima = cuotasPrevias[0];
  let intervaloDias = 30;
  if (cuotasPrevias.length === 2) {
    const msPorDia = 24 * 60 * 60 * 1000;
    intervaloDias = Math.max(1, Math.round((new Date(cuotasPrevias[0].fecha_vencimiento) - new Date(cuotasPrevias[1].fecha_vencimiento)) / msPorDia));
  }
  const nuevaFecha = new Date(ultima.fecha_vencimiento);
  nuevaFecha.setDate(nuevaFecha.getDate() + intervaloDias);

  await db.promise().query(
    `INSERT INTO venta_cuotas (id_venta, numero_cuota, fecha_vencimiento, monto)
     VALUES (?, ?, ?, ?)`,
    [cuota.id_venta, ultima.numero_cuota + 1, soloFechaLocal(nuevaFecha), -diferencia]
  );
}

// Expande los ítems de tipo combo (id_combo + cantidad de combos) en líneas de
// producto individuales (una por cada producto del combo), repartiendo el
// precio_combo proporcionalmente al precio publicado de cada producto. El
// último producto del combo se lleva el resto exacto para no arrastrar
// diferencias de redondeo. Los ítems que ya son de producto pasan intactos.
async function expandirItemsConCombos(items) {
  const resultado = [];
  for (const it of items) {
    if (!it.id_combo) { resultado.push(it); continue; }

    const cantidadCombo = Number(it.cantidad) || 0;
    if (cantidadCombo <= 0) continue;

    const [[combo]] = await db.promise().query(
      `SELECT id_combo, precio_combo FROM combos WHERE id_combo = ? AND activo = 1`,
      [it.id_combo]
    );
    if (!combo) throw new Error(`Combo no encontrado o inactivo (id ${it.id_combo})`);

    const [detalle] = await db.promise().query(
      `SELECT cd.id_producto, cd.cantidad, p.precio_publico, p.precio_mayor
       FROM combo_detalle cd JOIN productos p ON p.id_producto = cd.id_producto
       WHERE cd.id_combo = ?`,
      [it.id_combo]
    );
    if (!detalle.length) throw new Error(`El combo "${combo.id_combo}" no tiene productos configurados`);

    const totalPrecio = +(Number(combo.precio_combo) * cantidadCombo).toFixed(2);
    const pesos = detalle.map(d => Number(d.precio_publico || d.precio_mayor || 0) * Number(d.cantidad));
    const sumaPesos = pesos.reduce((a, b) => a + b, 0);

    let acumulado = 0;
    detalle.forEach((d, i) => {
      const cantidadTotal = +(Number(d.cantidad) * cantidadCombo).toFixed(4);
      const esUltimo = i === detalle.length - 1;
      const peso = sumaPesos > 0 ? pesos[i] / sumaPesos : 1 / detalle.length;
      const subtotalLinea = esUltimo ? +(totalPrecio - acumulado).toFixed(2) : +(totalPrecio * peso).toFixed(2);
      acumulado += subtotalLinea;

      resultado.push({
        id_producto:     d.id_producto,
        cantidad:        cantidadTotal,
        precio_unitario: cantidadTotal > 0 ? +(subtotalLinea / cantidadTotal).toFixed(4) : 0,
        descuento_porc:  0,
        impuesto_porc:   0,
        id_combo:        it.id_combo,
        numero_serie:    null,
        observacion:     it.observacion ?? null,
      });
    });
  }
  return resultado;
}

function calcTotalesVenta(items, body) {
  let subtotal = 0;
  for (const it of items) {
    const base = Number(it.cantidad) * Number(it.precio_unitario);
    const desc = base * (Number(it.descuento_porc ?? 0) / 100);
    const imp  = (base - desc) * (Number(it.impuesto_porc ?? 0) / 100);
    it._subtotal = +(base - desc + imp).toFixed(2);
    subtotal    += it._subtotal;
  }
  const descPorc  = +(Number(body.descuento_porc  ?? 0)).toFixed(2);
  const descMonto = +(subtotal * descPorc / 100).toFixed(2);
  const impuesto  = +(Number(body.impuesto ?? 0)).toFixed(2);
  const total     = +(subtotal - descMonto + impuesto).toFixed(2);
  return { subtotal: +subtotal.toFixed(2), descuento_porc: descPorc, descuento_monto: descMonto, impuesto, total };
}

async function recalcularAlertas(detalle, id_deposito) {
  for (const item of detalle) {
    const [[prod]] = await db.promise().query(
      `SELECT COALESCE(stock_minimo, 0) AS stock_minimo FROM productos WHERE id_producto = ?`,
      [item.id_producto]
    );
    const stockMin = Number(prod?.stock_minimo ?? 0);
    if (stockMin === 0) continue;

    const [[st]] = await db.promise().query(
      `SELECT COALESCE(cantidad, 0) AS cant FROM stock WHERE id_producto = ? AND id_deposito = ?`,
      [item.id_producto, id_deposito]
    );
    const cantActual = Number(st?.cant ?? 0);
    if (cantActual >= stockMin) continue;

    const [[alerta]] = await db.promise().query(
      `SELECT id_alerta FROM alertas_stock WHERE id_producto = ? AND id_deposito = ? AND atendida = 0 LIMIT 1`,
      [item.id_producto, id_deposito]
    );
    if (alerta) {
      await db.promise().query(
        `UPDATE alertas_stock SET cantidad_actual = ?, stock_minimo = ?, fecha_generada = NOW()
         WHERE id_alerta = ?`,
        [cantActual, stockMin, alerta.id_alerta]
      );
    } else {
      await db.promise().query(
        `INSERT INTO alertas_stock (id_producto, id_deposito, cantidad_actual, stock_minimo)
         VALUES (?,?,?,?)`,
        [item.id_producto, id_deposito, cantActual, stockMin]
      );
    }
  }
}

// ── Listar ventas ─────────────────────────────────────────────────────────────

const getVentas = async (req, res) => {
  try {
    const { estado, tipo_venta, id_cliente, id_sucursal, id_vendedor, fecha_desde, fecha_hasta, q, page = 1, limit = 20 } = req.query;
    const limitNum = Math.min(Number(limit) || 20, 200);
    const offset = (Number(page) - 1) * limitNum;
    const conds = [], vals = [];

    // ── Filtro por alcance del permiso ────────────────────────────────────
    const verTodas    = req.ability.can('ver_todas',    'ventas');
    const verSucursal = req.ability.can('ver_sucursal', 'ventas');
    const idSucursalUser = req.user.id_sucursal;
    const idUsuario      = req.user.id_usuario;

    if (verTodas) {
      // sin restricción — puede ver todo y filtrar libremente
    } else if (verSucursal) {
      if (idSucursalUser) { conds.push('v.id_sucursal = ?'); vals.push(idSucursalUser); }
    } else {
      // ver_propias — solo sus ventas
      conds.push('v.id_vendedor = ?'); vals.push(idUsuario);
    }

    if (estado)      { conds.push('v.estado = ?');                         vals.push(estado); }
    if (tipo_venta)  { conds.push('v.tipo_venta = ?');                     vals.push(tipo_venta); }
    if (id_cliente)  { conds.push('v.id_cliente = ?');                     vals.push(id_cliente); }
    // id_sucursal acepta una o varias, separadas por coma ("3" o "1,3,7"),
    // porque el listado filtra con chips de encendido/apagado por sucursal.
    if (verTodas && id_sucursal) {
      const ids = String(id_sucursal).split(',')
        .map(n => Number(n.trim()))
        .filter(n => Number.isInteger(n) && n > 0);
      if (ids.length) {
        conds.push(`v.id_sucursal IN (${ids.map(() => '?').join(',')})`);
        vals.push(...ids);
      } else {
        // Pidió explícitamente una lista vacía (apagó todas las sucursales).
        conds.push('1 = 0');
      }
    }
    if (verTodas && id_vendedor) { conds.push('v.id_vendedor = ?');        vals.push(id_vendedor); }
    if (fecha_desde) { conds.push('DATE(v.fecha) >= ?');                   vals.push(fecha_desde); }
    if (fecha_hasta) { conds.push('DATE(v.fecha) <= ?');                   vals.push(fecha_hasta); }
    if (q)           {
      conds.push('(v.numero LIKE ? OR c.razon_social LIKE ? OR CONCAT(c.nombres," ",c.apellidos) LIKE ? OR v.numero_factura LIKE ?)');
      vals.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
    }

    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';

    const [[{ total }]] = await db.promise().query(
      `SELECT COUNT(*) AS total
       FROM ventas v
       JOIN clientes  c ON c.id_cliente  = v.id_cliente
       JOIN sucursales s ON s.id_sucursal = v.id_sucursal
       JOIN depositos  d ON d.id_deposito = v.id_deposito
       JOIN usuarios   u ON u.id_usuario  = v.id_vendedor
       ${where}`, vals
    );

    const [rows] = await db.promise().query(
      `SELECT v.id_venta, v.numero, v.numero_factura, v.tipo_venta, v.estado,
              v.condicion_pago, v.fecha, v.total, v.saldo_pendiente,
              c.razon_social AS cliente_razon, c.nombres AS cliente_nombres, c.apellidos AS cliente_apellidos,
              c.codigo AS cliente_codigo,
              s.nombre AS sucursal_nombre,
              d.nombre AS deposito_nombre,
              CONCAT(u.nombres,' ',u.apellidos) AS vendedor_nombre
       FROM ventas v
       JOIN clientes  c ON c.id_cliente  = v.id_cliente
       JOIN sucursales s ON s.id_sucursal = v.id_sucursal
       JOIN depositos  d ON d.id_deposito = v.id_deposito
       JOIN usuarios   u ON u.id_usuario  = v.id_vendedor
       ${where}
       ORDER BY v.fecha DESC
       LIMIT ? OFFSET ?`, [...vals, limitNum, offset]
    );
    res.json({ ventas: rows, total: Number(total), page: Number(page), limit: limitNum });
  } catch (err) {
    console.error('[getVentas]', err);
    res.status(500).json({ error: 'Error al obtener ventas' });
  }
};

// ── Obtener una venta ─────────────────────────────────────────────────────────

const getVenta = async (req, res) => {
  try {
    const { id } = req.params;
    const [[venta]] = await db.promise().query(
      `SELECT v.*,
              c.razon_social AS cliente_razon, c.nombres AS cliente_nombres, c.apellidos AS cliente_apellidos,
              c.documento AS cliente_documento, c.telefono AS cliente_telefono,
              c.tipo_documento, c.tipo_cliente, c.permite_credito, c.limite_credito, c.saldo_actual AS cliente_saldo,
              s.nombre AS sucursal_nombre,
              d.nombre AS deposito_nombre, d.codigo AS deposito_codigo,
              mon.codigo AS moneda_codigo, mon.simbolo AS moneda_simbolo,
              CONCAT(u.nombres,' ',u.apellidos) AS vendedor_nombre
       FROM ventas v
       JOIN clientes   c   ON c.id_cliente   = v.id_cliente
       JOIN sucursales s   ON s.id_sucursal  = v.id_sucursal
       JOIN depositos  d   ON d.id_deposito  = v.id_deposito
       JOIN monedas    mon ON mon.id_moneda  = v.id_moneda
       JOIN usuarios   u   ON u.id_usuario   = v.id_vendedor
       WHERE v.id_venta = ?`, [id]
    );
    if (!venta) return res.status(404).json({ mensaje: 'Venta no encontrada' });

    // Verificar alcance del permiso sobre esta venta específica
    const verTodas    = req.ability.can('ver_todas',    'ventas');
    const verSucursal = req.ability.can('ver_sucursal', 'ventas');
    if (!verTodas && verSucursal && venta.id_sucursal !== req.user.id_sucursal) {
      return res.status(403).json({ mensaje: 'No tenés acceso a esta venta' });
    }
    if (!verTodas && !verSucursal && venta.id_vendedor !== req.user.id_usuario) {
      return res.status(403).json({ mensaje: 'No tenés acceso a esta venta' });
    }

    const [detalle] = await db.promise().query(
      `SELECT vd.*, p.producto, p.codigo_interno, p.codigo_barras, p.imagen_url,
              p.modelo, p.color, p.detalle AS producto_detalle, p.capacidad, m.nombre AS marca,
              um.nombre AS unidad_nombre
       FROM venta_detalle vd
       JOIN productos       p  ON p.id_producto = vd.id_producto
       JOIN marcas          m  ON m.id_marca    = p.id_marca
       JOIN unidades_medida um ON um.id_unidad  = p.id_unidad
       WHERE vd.id_venta = ?
       ORDER BY vd.id_detalle`, [id]
    );

    // Unidades del inventario ligadas a cada fila. Van en una consulta aparte
    // y NO en un LEFT JOIN: una fila puede tener varias series colgadas (una
    // línea de cantidad 2 con sus dos unidades), y el JOIN devolvía la línea
    // una vez por serie, duplicando renglones en la pantalla y en la factura.
    // `id_serie` y `serie_numero_inventario` se conservan apuntando a la
    // primera, porque el modo edición del borrador los lee así: sin ellos no
    // sabe qué serie tenía cada fila y al guardar la libera en silencio.
    if (detalle.length) {
      const [seriesRows] = await db.promise().query(
        `SELECT id_venta_detalle, id_serie, numero_serie, imagen_url
         FROM compra_detalle_series
         WHERE id_venta_detalle IN (?)
         ORDER BY id_serie`,
        [detalle.map(d => d.id_detalle)]
      );
      const porDetalle = new Map();
      for (const s of seriesRows) {
        if (!porDetalle.has(s.id_venta_detalle)) porDetalle.set(s.id_venta_detalle, []);
        porDetalle.get(s.id_venta_detalle).push({
          id_serie: s.id_serie, numero_serie: s.numero_serie, imagen_url: s.imagen_url,
        });
      }
      for (const d of detalle) {
        d.series = porDetalle.get(d.id_detalle) ?? [];
        d.id_serie = d.series[0]?.id_serie ?? null;
        d.serie_numero_inventario = d.series[0]?.numero_serie ?? null;
      }
    }

    const [cuotas] = await db.promise().query(
      `SELECT * FROM venta_cuotas WHERE id_venta = ? ORDER BY numero_cuota`, [id]
    );

    const [pagos] = await db.promise().query(
      `SELECT pv.*, CONCAT(u.nombres,' ',u.apellidos) AS usuario_nombre
       FROM pagos_venta pv
       JOIN usuarios u ON u.id_usuario = pv.id_usuario
       WHERE pv.id_venta = ?
       ORDER BY pv.fecha DESC`, [id]
    );

    const [devoluciones] = await db.promise().query(
      `SELECT dv.*, CONCAT(u.nombres,' ',u.apellidos) AS usuario_nombre
       FROM devoluciones_venta dv
       JOIN usuarios u ON u.id_usuario = dv.id_usuario
       WHERE dv.id_venta = ?
       ORDER BY dv.fecha DESC`, [id]
    );

    res.json({ ...venta, detalle, cuotas, pagos, devoluciones });
  } catch (err) {
    console.error('[getVenta]', err);
    res.status(500).json({ error: 'Error al obtener venta' });
  }
};

// ── Vista previa (mismo que getVenta) ─────────────────────────────────────────

const getPreview = getVenta;

// ── Crear venta (BORRADOR) ────────────────────────────────────────────────────

const createVenta = async (req, res) => {
  try {
    const {
      tipo_venta = 'MENOR', id_sucursal, id_deposito, id_cliente, id_moneda = 1,
      tipo_cambio = 1, condicion_pago = 'CONTADO', dias_credito = 0, num_cuotas = 1,
      descuento_porc = 0, impuesto = 0, requiere_entrega = 0,
      direccion_entrega, fecha_entrega, observaciones, items: itemsRaw = [],
      id_vendedor,
    } = req.body;

    if (!id_sucursal || !id_deposito || !id_cliente) {
      return res.status(400).json({ mensaje: 'Sucursal, depósito y cliente son obligatorios' });
    }

    let items;
    try {
      items = await expandirItemsConCombos(itemsRaw);
    } catch (err) {
      return res.status(400).json({ mensaje: err.message });
    }
    if (!items.length) {
      return res.status(400).json({ mensaje: 'Debe agregar al menos un producto' });
    }
    for (const it of items) {
      if (!it.id_producto) return res.status(400).json({ mensaje: 'Cada ítem debe tener un producto seleccionado' });
      if (Number(it.cantidad) <= 0) return res.status(400).json({ mensaje: 'La cantidad de cada ítem debe ser mayor a 0' });
      if (Number(it.precio_unitario) < 0) return res.status(400).json({ mensaje: 'El precio unitario no puede ser negativo' });
      if (it.series !== undefined) {
        const norm = normalizarIdsSerie(it.series);
        if (!norm.ok) return res.status(400).json({ mensaje: 'Las series elegidas no son válidas' });
        it.series = norm.ids;
      }
      // Números escritos a mano: se validan acá para no llegar a la
      // transacción con basura, y el cupo se cuenta junto con las elegidas de
      // la lista — las dos ocupan una unidad de la línea.
      const normEscritas = normalizarSeriesEscritas(it.series_nuevas);
      if (!normEscritas.ok) {
        return res.status(400).json({ mensaje: 'Los números de serie escritos no son válidos: revisá que no estén repetidos' });
      }
      it.series_nuevas = normEscritas.numeros;
      if ((it.series?.length ?? 0) + it.series_nuevas.length > Number(it.cantidad)) {
        return res.status(400).json({ mensaje: 'Elegiste más series de las que caben en la cantidad' });
      }
    }

    // Validate descuentos
    const DESCUENTO_MAX_NORMAL = 15;
    const descuentoMax = Math.max(Number(descuento_porc) || 0, ...items.map(it => Number(it.descuento_porc ?? 0)));
    if (descuentoMax > 0) {
      const puedeDesc     = req.ability.can('aplicar_descuento',      'ventas');
      const puedeDescAlto = req.ability.can('aplicar_descuento_alto', 'ventas');
      if (!puedeDesc && !puedeDescAlto) {
        return res.status(403).json({ mensaje: 'No tenés permiso para aplicar descuentos' });
      }
      if (descuentoMax > DESCUENTO_MAX_NORMAL && !puedeDescAlto) {
        return res.status(403).json({ mensaje: `El descuento (${descuentoMax}%) supera el límite estándar (${DESCUENTO_MAX_NORMAL}%). Requiere permiso de descuento alto` });
      }
    }

    // Validate credit
    if (condicion_pago === 'CREDITO') {
      const [[cli]] = await db.promise().query(
        `SELECT permite_credito, limite_credito, saldo_actual FROM clientes WHERE id_cliente = ?`, [id_cliente]
      );
      if (!cli?.permite_credito) {
        return res.status(400).json({ mensaje: 'El cliente no tiene habilitado el crédito' });
      }
      const { total: totalPreview } = calcTotalesVenta(items, { descuento_porc, impuesto });
      const nuevoSaldo = Number(cli.saldo_actual) + totalPreview;
      if (nuevoSaldo > Number(cli.limite_credito)) {
        return res.status(400).json({
          mensaje: `Excede el límite de crédito del cliente (Límite: ${cli.limite_credito}, Saldo: ${cli.saldo_actual}, Venta: ${totalPreview.toFixed(2)})`,
        });
      }
    }

    // Check PERMITIR_VENTA_SIN_STOCK config
    const [[cfgStock]] = await db.promise().query(
      `SELECT valor FROM configuracion_sistema WHERE clave = 'PERMITIR_VENTA_SIN_STOCK'`
    );
    const permitirSinStock = cfgStock?.valor === 'true' || cfgStock?.valor === '1';

    // Validate stock per item
    if (!permitirSinStock) {
      for (const it of items) {
        const [[st]] = await db.promise().query(
          `SELECT COALESCE(cantidad_disponible, 0) AS disponible FROM stock WHERE id_producto = ? AND id_deposito = ?`,
          [it.id_producto, id_deposito]
        );
        const disponible = Number(st?.disponible ?? 0);
        if (disponible < Number(it.cantidad)) {
          const [[prod]] = await db.promise().query(`SELECT producto FROM productos WHERE id_producto = ?`, [it.id_producto]);
          return res.status(400).json({ mensaje: `Stock insuficiente para "${prod?.producto ?? it.id_producto}". Disponible: ${disponible}` });
        }
      }
    }

    const { subtotal, descuento_monto, total } = calcTotalesVenta(items, { descuento_porc, impuesto });
    const numero = await generarNumero('VEN', 'ventas');

    const limpiaFechaEntrega = fecha_entrega && fecha_entrega.trim() !== '' ? fecha_entrega : null;
    const limpiaDireccionEntrega = direccion_entrega && direccion_entrega.trim() !== '' ? direccion_entrega : null;

    // De aquí en más corre dentro de una transacción propia: si alguna serie
    // elegida ya no está disponible (marcarVendida lanza SERIE_NO_DISPONIBLE),
    // hay que revertir la venta completa, no solo la fila de esa serie.
    const conn = await db.promise().getConnection();
    let id_venta, detalleCreado;
    try {
      await conn.beginTransaction();

      const [ins] = await conn.query(
        `INSERT INTO ventas (numero, tipo_venta, id_sucursal, id_deposito, id_cliente, id_vendedor,
          id_usuario_registro,
          id_moneda, tipo_cambio, condicion_pago, dias_credito, num_cuotas, fecha_vencimiento,
          subtotal, descuento_porc, descuento_monto, impuesto, total, saldo_pendiente,
          estado, requiere_entrega, direccion_entrega, fecha_entrega, observaciones)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,'BORRADOR',?,?,?,?)`,
        [
          numero, tipo_venta, id_sucursal, id_deposito, id_cliente,
          id_vendedor || req.user.id_usuario,
          req.user.id_usuario,
          id_moneda, tipo_cambio, condicion_pago, dias_credito, Math.max(1, Number(num_cuotas) || 1),
          condicion_pago === 'CREDITO' && dias_credito > 0
            ? fechaEnDiasLocal(dias_credito)
            : null,
          subtotal, descuento_porc, descuento_monto, impuesto, total,
          requiere_entrega,
          limpiaDireccionEntrega,
          limpiaFechaEntrega,
          observaciones ?? null,
        ]
      );
      id_venta = ins.insertId;

      // Porcentaje de comisión del vendedor asignado
      const id_vendedor_real = id_vendedor || req.user.id_usuario;
      const [[vendedorComision]] = await conn.query(
        `SELECT porcentaje_comision FROM usuarios WHERE id_usuario = ?`, [id_vendedor_real]
      );
      const porcentaje_comision = Number(vendedorComision?.porcentaje_comision ?? 0);

      detalleCreado = [];
      for (const it of items) {
        const [[st]] = await conn.query(
          `SELECT COALESCE(costo_promedio, 0) AS costo FROM stock WHERE id_producto = ? AND id_deposito = ?`,
          [it.id_producto, id_deposito]
        );
        const costo_unitario = Number(st?.costo ?? 0);
        const [[prod]] = await conn.query(
          `SELECT bono, precio_publico, precio_mayor FROM productos WHERE id_producto = ?`, [it.id_producto]
        );
        const bono_vendedor = Number(prod?.bono ?? 0);
        const precio_base = +(tipo_venta === 'MAYOR'
          ? (Number(prod?.precio_mayor) || Number(prod?.precio_publico) || 0)
          : (Number(prod?.precio_publico) || 0)).toFixed(2);
        const sobreprecio = Math.max(0, Number(it.precio_unitario) - precio_base);
        const comision_monto = +(sobreprecio * porcentaje_comision / 100).toFixed(2);

        const filas = await insertarLineaVentaConSeries(conn, {
          id_venta, id_deposito, it, precio_base, costo_unitario, bono_vendedor, comision_monto,
          id_usuario: req.user.id_usuario,
        });
        detalleCreado.push(...filas);
      }

      await conn.commit();
    } catch (err) {
      await conn.rollback().catch(() => {});
      if (err.message === 'SERIE_NO_DISPONIBLE') {
        return res.status(409).json({ mensaje: 'Una de las series elegidas ya no está disponible, volvé a elegir' });
      }
      if (err.message === 'SERIE_REPETIDA_EN_LINEA') {
        return res.status(400).json({ mensaje: `El número ${err.numero} ya está elegido en esa línea` });
      }
      {
        const m = mensajeDeSerieEscrita(err);
        if (m) return res.status(400).json({ mensaje: m });
      }
      throw err;
    } finally {
      conn.release();
    }

    await auditLog(req.user.id_usuario, 'ventas', id_venta, 'INSERT', getIp(req));
    res.status(201).json({ id_venta, numero, detalle: detalleCreado, mensaje: 'Venta creada como borrador' });
  } catch (err) {
    console.error('[createVenta]', err);
    res.status(500).json({ error: 'Error al crear venta' });
  }
};

// ── Actualizar venta borrador ─────────────────────────────────────────────────

const updateVenta = async (req, res) => {
  try {
    const { id } = req.params;
    const [[venta]] = await db.promise().query(`SELECT estado, id_deposito FROM ventas WHERE id_venta = ?`, [id]);
    if (!venta) return res.status(404).json({ mensaje: 'Venta no encontrada' });
    if (venta.estado !== 'BORRADOR') return res.status(400).json({ mensaje: 'Solo se puede editar una venta en borrador' });

    const {
      id_cliente, id_moneda, tipo_cambio, condicion_pago, dias_credito, num_cuotas = 1,
      descuento_porc = 0, impuesto = 0, requiere_entrega, direccion_entrega,
      fecha_entrega, observaciones, items: itemsRaw = [], id_vendedor,
    } = req.body;

    let items;
    try {
      items = await expandirItemsConCombos(itemsRaw);
    } catch (err) {
      return res.status(400).json({ mensaje: err.message });
    }
    if (!items.length) return res.status(400).json({ mensaje: 'Debe agregar al menos un producto' });
    for (const it of items) {
      if (!it.id_producto) return res.status(400).json({ mensaje: 'Cada ítem debe tener un producto seleccionado' });
      if (Number(it.cantidad) <= 0) return res.status(400).json({ mensaje: 'La cantidad de cada ítem debe ser mayor a 0' });
      if (Number(it.precio_unitario) < 0) return res.status(400).json({ mensaje: 'El precio unitario no puede ser negativo' });
      if (it.series !== undefined) {
        const norm = normalizarIdsSerie(it.series);
        if (!norm.ok) return res.status(400).json({ mensaje: 'Las series elegidas no son válidas' });
        it.series = norm.ids;
      }
      // Números escritos a mano: se validan acá para no llegar a la
      // transacción con basura, y el cupo se cuenta junto con las elegidas de
      // la lista — las dos ocupan una unidad de la línea.
      const normEscritas = normalizarSeriesEscritas(it.series_nuevas);
      if (!normEscritas.ok) {
        return res.status(400).json({ mensaje: 'Los números de serie escritos no son válidos: revisá que no estén repetidos' });
      }
      it.series_nuevas = normEscritas.numeros;
      if ((it.series?.length ?? 0) + it.series_nuevas.length > Number(it.cantidad)) {
        return res.status(400).json({ mensaje: 'Elegiste más series de las que caben en la cantidad' });
      }
    }

    // Validate descuentos
    const DESCUENTO_MAX_NORMAL_U = 15;
    const descuentoMaxU = Math.max(Number(descuento_porc) || 0, ...items.map(it => Number(it.descuento_porc ?? 0)));
    if (descuentoMaxU > 0) {
      const puedeDesc     = req.ability.can('aplicar_descuento',      'ventas');
      const puedeDescAlto = req.ability.can('aplicar_descuento_alto', 'ventas');
      if (!puedeDesc && !puedeDescAlto) {
        return res.status(403).json({ mensaje: 'No tenés permiso para aplicar descuentos' });
      }
      if (descuentoMaxU > DESCUENTO_MAX_NORMAL_U && !puedeDescAlto) {
        return res.status(403).json({ mensaje: `El descuento (${descuentoMaxU}%) supera el límite estándar (${DESCUENTO_MAX_NORMAL_U}%). Requiere permiso de descuento alto` });
      }
    }

    const { subtotal, descuento_monto, total } = calcTotalesVenta(items, { descuento_porc, impuesto });

    const limpiaFechaEntrega = fecha_entrega && fecha_entrega.trim() !== '' ? fecha_entrega : null;
    const limpiaDireccionEntrega = direccion_entrega && direccion_entrega.trim() !== '' ? direccion_entrega : null;

    // Igual que en createVenta: si una serie elegida ya no está disponible,
    // hay que revertir toda la actualización (incluido el UPDATE de ventas y
    // el DELETE+re-INSERT de venta_detalle), no solo la fila de esa serie.
    const conn = await db.promise().getConnection();
    try {
      await conn.beginTransaction();

      await conn.query(
        `UPDATE ventas SET id_cliente=?, id_moneda=?, tipo_cambio=?, condicion_pago=?, dias_credito=?, num_cuotas=?,
          fecha_vencimiento=?, subtotal=?, descuento_porc=?, descuento_monto=?, impuesto=?, total=?,
          requiere_entrega=?, direccion_entrega=?, fecha_entrega=?, observaciones=?,
          id_vendedor=COALESCE(?,id_vendedor)
         WHERE id_venta = ?`,
        [
          id_cliente, id_moneda, tipo_cambio, condicion_pago, dias_credito, Math.max(1, Number(num_cuotas) || 1),
          condicion_pago === 'CREDITO' && dias_credito > 0
            ? fechaEnDiasLocal(dias_credito)
            : null,
          subtotal, descuento_porc, descuento_monto, impuesto, total,
          requiere_entrega ?? 0,
          limpiaDireccionEntrega,
          limpiaFechaEntrega,
          observaciones ?? null,
          id_vendedor || null,
          id,
        ]
      );

      // Si el borrador ya tenía líneas con series asociadas, hay que
      // liberarlas (volver a EN_STOCK) ANTES del DELETE: la FK
      // fk_cds_venta_detalle es RESTRICT, así que borrar una fila de
      // venta_detalle todavía referenciada desde compra_detalle_series
      // rompe con un error de integridad (500), no un 4xx controlado.
      const [seriesLinkadasRows] = await conn.query(
        `SELECT id_serie FROM compra_detalle_series
         WHERE id_venta_detalle IN (SELECT id_detalle FROM venta_detalle WHERE id_venta = ?)`,
        [id]
      );
      if (seriesLinkadasRows.length) {
        await productoSeries.revertirVenta(dbTx(conn), seriesLinkadasRows.map(r => r.id_serie), {
          id_deposito_destino: venta.id_deposito,
        });
      }

      await conn.query(`DELETE FROM venta_detalle WHERE id_venta = ?`, [id]);
      const [[ventaFull]] = await conn.query(
        `SELECT id_deposito, id_vendedor, tipo_venta FROM ventas WHERE id_venta = ?`, [id]
      );

      // Porcentaje de comisión del vendedor (puede haber cambiado en este update)
      const id_vendedor_up = id_vendedor || ventaFull.id_vendedor;
      const [[vendedorComisionUp]] = await conn.query(
        `SELECT porcentaje_comision FROM usuarios WHERE id_usuario = ?`, [id_vendedor_up]
      );
      const porcentaje_comision_up = Number(vendedorComisionUp?.porcentaje_comision ?? 0);
      const tipo_venta_up = ventaFull.tipo_venta;

      for (const it of items) {
        const [[st]] = await conn.query(
          `SELECT COALESCE(costo_promedio, 0) AS costo FROM stock WHERE id_producto = ? AND id_deposito = ?`,
          [it.id_producto, ventaFull.id_deposito]
        );
        const costo_unitario = Number(st?.costo ?? 0);
        const [[prod]] = await conn.query(
          `SELECT bono, precio_publico, precio_mayor FROM productos WHERE id_producto = ?`, [it.id_producto]
        );
        const bono_vendedor = Number(prod?.bono ?? 0);
        const precio_base = +(tipo_venta_up === 'MAYOR'
          ? (Number(prod?.precio_mayor) || Number(prod?.precio_publico) || 0)
          : (Number(prod?.precio_publico) || 0)).toFixed(2);
        const sobreprecio = Math.max(0, Number(it.precio_unitario) - precio_base);
        const comision_monto = +(sobreprecio * porcentaje_comision_up / 100).toFixed(2);

        await insertarLineaVentaConSeries(conn, {
          id_venta: id, id_deposito: ventaFull.id_deposito, it, precio_base, costo_unitario, bono_vendedor, comision_monto,
          id_usuario: req.user.id_usuario,
        });
      }

      await conn.commit();
    } catch (err) {
      await conn.rollback().catch(() => {});
      if (err.message === 'SERIE_NO_DISPONIBLE') {
        return res.status(409).json({ mensaje: 'Una de las series elegidas ya no está disponible, volvé a elegir' });
      }
      if (err.message === 'SERIE_REPETIDA_EN_LINEA') {
        return res.status(400).json({ mensaje: `El número ${err.numero} ya está elegido en esa línea` });
      }
      {
        const m = mensajeDeSerieEscrita(err);
        if (m) return res.status(400).json({ mensaje: m });
      }
      throw err;
    } finally {
      conn.release();
    }

    await auditLog(req.user.id_usuario, 'ventas', id, 'UPDATE', getIp(req));
    res.json({ mensaje: 'Venta actualizada' });
  } catch (err) {
    console.error('[updateVenta]', err);
    res.status(500).json({ error: 'Error al actualizar venta' });
  }
};

// ── Emitir venta ──────────────────────────────────────────────────────────────

// Genera las cuotas de una venta a crédito (usado al emitir y al convertir cotizaciones)
async function generarCuotasVenta(id_venta, total, dias_credito, num_cuotas) {
  if (!(dias_credito > 0)) return;
  const numCuotas  = Math.max(1, Number(num_cuotas) || 1);
  const montoBase  = Math.floor((Number(total) / numCuotas) * 100) / 100;
  for (let n = 1; n <= numCuotas; n++) {
    const monto = n < numCuotas
      ? montoBase
      : +(Number(total) - montoBase * (numCuotas - 1)).toFixed(2);
    const fechaVenc = fechaEnDiasLocal(dias_credito * n);
    await db.promise().query(
      `INSERT INTO venta_cuotas (id_venta, numero_cuota, fecha_vencimiento, monto) VALUES (?,?,?,?)`,
      [id_venta, n, fechaVenc, monto]
    );
  }
}

// ── Actualizar solo las observaciones ────────────────────────────────────────
//
// Van aparte de updateVenta porque esa ruta solo deja tocar borradores y pide
// la venta entera. Las observaciones son una nota de texto que sale impresa en
// el recibo, así que hace falta poder escribirla o corregirla también después
// de emitir la venta, sin reabrir el documento.

const MAX_OBSERVACIONES = 2000;

const actualizarObservaciones = async (req, res) => {
  try {
    const { id } = req.params;
    const { observaciones } = req.body;

    if (observaciones !== null && observaciones !== undefined && typeof observaciones !== 'string') {
      return res.status(400).json({ mensaje: 'Las observaciones deben ser texto' });
    }
    const texto = (observaciones ?? '').trim();
    if (texto.length > MAX_OBSERVACIONES) {
      return res.status(400).json({ mensaje: `Las observaciones no pueden pasar de ${MAX_OBSERVACIONES} caracteres` });
    }

    const [upd] = await db.promise().query(
      `UPDATE ventas SET observaciones = ? WHERE id_venta = ?`, [texto || null, id]
    );
    if (!upd.affectedRows) return res.status(404).json({ mensaje: 'Venta no encontrada' });

    await auditLog(req.user.id_usuario, 'ventas', id, 'UPDATE', getIp(req));
    res.json({ observaciones: texto || null });
  } catch (err) {
    console.error('[actualizarObservaciones]', err);
    res.status(500).json({ mensaje: 'Error al guardar las observaciones' });
  }
};

const emitirVenta = async (req, res) => {
  try {
    const { id } = req.params;
    const { numero_factura } = req.body;

    const [[venta]] = await db.promise().query(
      `SELECT v.*, c.saldo_actual AS cliente_saldo, c.permite_credito, c.limite_credito, c.dias_credito AS cli_dias_credito
       FROM ventas v JOIN clientes c ON c.id_cliente = v.id_cliente
       WHERE v.id_venta = ?`, [id]
    );
    if (!venta) return res.status(404).json({ mensaje: 'Venta no encontrada' });
    if (venta.estado !== 'BORRADOR') return res.status(400).json({ mensaje: 'Solo se puede emitir una venta en borrador' });

    // Verificar que el usuario tenga una caja (arqueo) abierta
    const [[arqueoAbierto]] = await db.promise().query(
      `SELECT id_arqueo FROM arqueos_caja WHERE id_usuario = ? AND estado = 'ABIERTA' LIMIT 1`,
      [req.user.id_usuario]
    );
    if (!arqueoAbierto) {
      return res.status(400).json({ mensaje: 'Debes abrir una caja antes de emitir una venta', sin_caja: true });
    }

    // Credit validation
    if (venta.condicion_pago === 'CREDITO') {
      const puedeVenderCredito  = req.ability.can('vender_credito',  'ventas');
      const puedeAprobarCredito = req.ability.can('aprobar_credito', 'ventas');
      if (!puedeVenderCredito && !puedeAprobarCredito) {
        return res.status(403).json({ mensaje: 'No tenés permiso para emitir ventas a crédito' });
      }
      if (!venta.permite_credito) return res.status(400).json({ mensaje: 'El cliente no tiene crédito habilitado' });
      const nuevoSaldo = Number(venta.cliente_saldo) + Number(venta.total);
      if (nuevoSaldo > Number(venta.limite_credito)) {
        return res.status(400).json({
          mensaje: `Excede el límite de crédito del cliente (Límite: ${venta.limite_credito}, Saldo: ${venta.cliente_saldo}, Venta: ${venta.total})`,
        });
      }
    }

    const [detalle] = await db.promise().query(
      `SELECT vd.id_detalle, vd.id_producto, vd.cantidad, vd.precio_unitario, vd.subtotal, vd.costo_unitario,
              p.producto
       FROM venta_detalle vd JOIN productos p ON p.id_producto = vd.id_producto
       WHERE vd.id_venta = ?`, [id]
    );

    // Check PERMITIR_VENTA_SIN_STOCK
    const [[cfgStock]] = await db.promise().query(
      `SELECT valor FROM configuracion_sistema WHERE clave = 'PERMITIR_VENTA_SIN_STOCK'`
    );
    const permitirSinStock = cfgStock?.valor === 'true' || cfgStock?.valor === '1';

    // Validate stock for all items. Se suma la cantidad por producto antes de
    // comparar: una misma línea del carrito puede haberse partido en varias
    // filas de venta_detalle (una por cada serie elegida, más el resto), y el
    // mismo producto también puede aparecer en dos líneas distintas. Comparar
    // fila por fila aprobaría cada una por separado aunque el total supere el
    // disponible.
    const requeridoPorProducto = new Map();
    for (const item of detalle) {
      const prev = requeridoPorProducto.get(item.id_producto);
      requeridoPorProducto.set(item.id_producto, {
        producto: item.producto,
        cantidad: (prev?.cantidad ?? 0) + Number(item.cantidad),
      });
    }
    for (const [id_producto, req_] of requeridoPorProducto) {
      const [[st]] = await db.promise().query(
        `SELECT COALESCE(cantidad_disponible, 0) AS disponible FROM stock WHERE id_producto = ? AND id_deposito = ?`,
        [id_producto, venta.id_deposito]
      );
      const disponible = Number(st?.disponible ?? 0);
      if (!permitirSinStock && disponible < req_.cantidad) {
        return res.status(400).json({
          mensaje: `Stock insuficiente para "${req_.producto}". Disponible: ${disponible}, requerido: ${req_.cantidad}`
        });
      }
    }

    const tm = await tipoMov('VENTA');
    if (!tm) return res.status(500).json({ mensaje: 'Falta tipo_movimiento VENTA en la BD' });

    // Decrease stock and insert kardex for each item
    for (const item of detalle) {
      await db.promise().query(
        `UPDATE stock SET cantidad = cantidad - ?, fecha_ult_movimiento = NOW()
         WHERE id_producto = ? AND id_deposito = ?`,
        [item.cantidad, item.id_producto, venta.id_deposito]
      );

      const [[nuevoStock]] = await db.promise().query(
        `SELECT COALESCE(cantidad, 0) AS cant, COALESCE(costo_promedio, 0) AS costo
         FROM stock WHERE id_producto = ? AND id_deposito = ?`,
        [item.id_producto, venta.id_deposito]
      );

      // El costo de la venta se congela al crear el borrador: si en ese
      // momento el depósito todavía no tenía costo (mercadería aún no
      // recibida, o stock cargado sin costo), quedó en 0 y la utilidad sale
      // 100%. Se refresca acá, al emitir, que es cuando el costo de venta
      // queda definitivo. Nunca se pisa un costo conocido con 0.
      let costoVenta = Number(nuevoStock?.costo ?? 0);
      if (costoVenta <= 0) {
        const [[otroDeposito]] = await db.promise().query(
          `SELECT costo_promedio FROM stock
           WHERE id_producto = ? AND costo_promedio > 0
           ORDER BY fecha_ult_movimiento DESC LIMIT 1`,
          [item.id_producto]
        );
        costoVenta = Number(otroDeposito?.costo_promedio ?? 0);
      }
      if (costoVenta > 0 && costoVenta !== Number(item.costo_unitario)) {
        await db.promise().query(
          `UPDATE venta_detalle SET costo_unitario = ? WHERE id_detalle = ?`,
          [costoVenta, item.id_detalle]
        );
      }

      await db.promise().query(
        `INSERT INTO kardex (id_producto, id_deposito, id_tipo_movimiento, cantidad, costo_unitario,
         saldo_cantidad, saldo_costo, documento_tipo, documento_id, documento_numero, id_usuario)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [
          item.id_producto, venta.id_deposito, tm.id_tipo_movimiento,
          item.cantidad, Number(nuevoStock?.costo ?? 0),
          Number(nuevoStock?.cant ?? 0), Number(nuevoStock?.costo ?? 0),
          'VENTA', id, venta.numero, req.user.id_usuario,
        ]
      );
    }

    // Generate cuotas if CREDITO
    await generarCuotasVenta(id, venta.total, venta.dias_credito, venta.num_cuotas);

    // Update venta estado
    await db.promise().query(
      `UPDATE ventas SET estado = 'EMITIDA', saldo_pendiente = total, numero_factura = ?, fecha = NOW()
       WHERE id_venta = ?`,
      [numero_factura ?? null, id]
    );

    // Update cliente saldo_actual
    await db.promise().query(
      `UPDATE clientes SET saldo_actual = saldo_actual + ? WHERE id_cliente = ?`,
      [venta.total, venta.id_cliente]
    );

    // Recalculate stock alerts
    await recalcularAlertas(detalle, venta.id_deposito);

    await auditLog(req.user.id_usuario, 'ventas', id, 'UPDATE', getIp(req));
    res.json({ mensaje: 'Venta emitida correctamente' });
  } catch (err) {
    console.error('[emitirVenta]', err);
    res.status(500).json({ error: 'Error al emitir venta' });
  }
};

// ── Registrar cobro ───────────────────────────────────────────────────────────

const registrarCobro = async (req, res) => {
  try {
    const { id } = req.params;
    const { id_cuota, metodo_pago, id_moneda = 1, tipo_cambio = 1, monto, numero_referencia, observaciones } = req.body;

    if (!monto || Number(monto) <= 0) return res.status(400).json({ mensaje: 'El monto debe ser mayor a 0' });
    if (!metodo_pago)                 return res.status(400).json({ mensaje: 'Método de pago requerido' });

    const [[venta]] = await db.promise().query(
      `SELECT v.id_venta, v.estado, v.saldo_pendiente, v.id_cliente, v.id_sucursal, v.numero
       FROM ventas v WHERE v.id_venta = ?`, [id]
    );
    if (!venta) return res.status(404).json({ mensaje: 'Venta no encontrada' });
    if (!['EMITIDA', 'PARCIAL'].includes(venta.estado)) {
      return res.status(400).json({ mensaje: 'Solo se puede cobrar una venta emitida o parcial' });
    }

    const montoNum = +Number(monto).toFixed(2);
    if (montoNum > Number(venta.saldo_pendiente)) {
      return res.status(400).json({ mensaje: `El monto (${montoNum}) supera el saldo pendiente (${venta.saldo_pendiente})` });
    }

    const numero = await generarNumero('COB', 'pagos_venta');

    // Obtener arqueo abierto del usuario (para todos los métodos de pago)
    const [[arqueoActivo]] = await db.promise().query(
      `SELECT id_arqueo FROM arqueos_caja
       WHERE id_usuario = ? AND estado = 'ABIERTA'
       ORDER BY fecha_apertura DESC LIMIT 1`,
      [req.user.id_usuario]
    );

    await db.promise().query(
      `INSERT INTO pagos_venta (numero, id_venta, id_cuota, id_cliente, id_sucursal, metodo_pago,
        id_moneda, tipo_cambio, monto, numero_referencia, id_usuario, observaciones, id_arqueo)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [numero, id, id_cuota ?? null, venta.id_cliente, venta.id_sucursal,
        metodo_pago, id_moneda, tipo_cambio, montoNum,
        numero_referencia ?? null, req.user.id_usuario, observaciones ?? null,
        arqueoActivo?.id_arqueo ?? null]
    );

    if (id_cuota) {
      await cascadaCuotaVenta(id_cuota, montoNum);
    }

    const nuevoSaldo = +(Number(venta.saldo_pendiente) - montoNum).toFixed(2);
    const nuevoEstado = nuevoSaldo <= 0 ? 'PAGADA' : 'PARCIAL';
    await db.promise().query(
      `UPDATE ventas SET saldo_pendiente = ?, estado = ? WHERE id_venta = ?`,
      [nuevoSaldo, nuevoEstado, id]
    );

    await db.promise().query(
      `UPDATE clientes SET saldo_actual = GREATEST(0, saldo_actual - ?) WHERE id_cliente = ?`,
      [montoNum, venta.id_cliente]
    );

    // Actualizar monto_cierre_sistema en el arqueo si el pago es en efectivo
    if (metodo_pago === 'EFECTIVO' && arqueoActivo) {
      await db.promise().query(
        `UPDATE arqueos_caja SET monto_cierre_sistema = monto_cierre_sistema + ? WHERE id_arqueo = ?`,
        [montoNum, arqueoActivo.id_arqueo]
      );
    }

    await auditLog(req.user.id_usuario, 'pagos_venta', id, 'INSERT', getIp(req));
    res.json({ numero, mensaje: 'Cobro registrado', nuevo_saldo: nuevoSaldo, nuevo_estado: nuevoEstado });
  } catch (err) {
    console.error('[registrarCobro]', err);
    res.status(500).json({ error: 'Error al registrar cobro' });
  }
};

// ── Anular cobro ──────────────────────────────────────────────────────────────

const anularCobro = async (req, res) => {
  try {
    const { id_pago } = req.params;

    const [[pago]] = await db.promise().query(`SELECT * FROM pagos_venta WHERE id_pago = ?`, [id_pago]);
    if (!pago) return res.status(404).json({ mensaje: 'Cobro no encontrado' });

    const [[venta]] = await db.promise().query(`SELECT estado FROM ventas WHERE id_venta = ?`, [pago.id_venta]);
    if (venta?.estado === 'ANULADA') return res.status(400).json({ mensaje: 'La venta está anulada' });

    await db.promise().query(
      `UPDATE ventas SET saldo_pendiente = saldo_pendiente + ?,
        estado = CASE WHEN estado = 'PAGADA' THEN 'PARCIAL' ELSE estado END
       WHERE id_venta = ?`,
      [pago.monto, pago.id_venta]
    );

    if (pago.id_cuota) {
      await db.promise().query(
        `UPDATE venta_cuotas
         SET monto_pagado = GREATEST(0, monto_pagado - ?),
             estado = CASE
               WHEN GREATEST(0, monto_pagado - ?) <= 0 THEN 'PENDIENTE'
               ELSE 'PARCIAL'
             END
         WHERE id_cuota = ?`,
        [pago.monto, pago.monto, pago.id_cuota]
      );
    }

    await db.promise().query(
      `UPDATE clientes SET saldo_actual = saldo_actual + ? WHERE id_cliente = ?`,
      [pago.monto, pago.id_cliente]
    );

    await db.promise().query(`DELETE FROM pagos_venta WHERE id_pago = ?`, [id_pago]);

    await auditLog(req.user.id_usuario, 'pagos_venta', id_pago, 'DELETE', getIp(req));
    res.json({ mensaje: 'Cobro anulado' });
  } catch (err) {
    console.error('[anularCobro]', err);
    res.status(500).json({ error: 'Error al anular cobro' });
  }
};

// ── Anular venta ──────────────────────────────────────────────────────────────

const anularVenta = async (req, res) => {
  const conn = await db.promise().getConnection();
  try {
    const { id } = req.params;
    const motivo = (req.body?.motivo ?? '').trim();
    if (!motivo) throw new ApiError(400, 'Debe indicar el motivo de la anulación');

    const [[venta]] = await conn.query(
      `SELECT v.*, d.id_deposito FROM ventas v JOIN depositos d ON d.id_deposito = v.id_deposito
       WHERE v.id_venta = ?`, [id]
    );
    if (!venta) throw new ApiError(404, 'Venta no encontrada');
    if (['ANULADA', 'DEVUELTA'].includes(venta.estado)) {
      throw new ApiError(400, 'La venta ya está anulada o devuelta');
    }

    await conn.beginTransaction();

    // Las series elegidas quedan VENDIDA desde que se guarda el borrador (no
    // recién al emitir la venta), así que liberarlas acá aplica igual para
    // un BORRADOR o una venta ya emitida: vuelven a EN_STOCK en el depósito
    // de esta venta, sin lo cual quedarían "perdidas" (VENDIDA para siempre,
    // sin stock normal que las respalde) aunque el resto de la anulación
    // revierta todo lo demás. Mismo patrón que revertirATransito al anular
    // una transferencia (inventarioOps.Controller.js).
    const [seriesVendidasRows] = await conn.query(
      `SELECT id_serie FROM compra_detalle_series
       WHERE id_venta_detalle IN (SELECT id_detalle FROM venta_detalle WHERE id_venta = ?)`,
      [id]
    );
    if (seriesVendidasRows.length) {
      await productoSeries.revertirVenta(dbTx(conn), seriesVendidasRows.map(r => r.id_serie), {
        id_deposito_destino: venta.id_deposito,
      });
    }

    if (venta.estado === 'BORRADOR') {
      await conn.query(
        `UPDATE ventas SET estado = 'ANULADA', motivo_anulacion = ? WHERE id_venta = ?`,
        [motivo, id]
      );
      await conn.commit();
      await auditLog(req.user.id_usuario, 'ventas', id, 'UPDATE', getIp(req));
      return res.json({ mensaje: 'Venta borrador anulada' });
    }

    const [detalle] = await conn.query(
      `SELECT id_producto, cantidad, precio_unitario FROM venta_detalle WHERE id_venta = ?`, [id]
    );

    const tm = await tipoMov('DEVOLUCION_VTA');
    if (!tm) throw new ApiError(500, 'Falta tipo_movimiento DEVOLUCION_VTA en la BD');

    for (const item of detalle) {
      await conn.query(
        `UPDATE stock SET cantidad = cantidad + ?, fecha_ult_movimiento = NOW()
         WHERE id_producto = ? AND id_deposito = ?`,
        [item.cantidad, item.id_producto, venta.id_deposito]
      );

      const [[nuevoStock]] = await conn.query(
        `SELECT COALESCE(cantidad, 0) AS cant, COALESCE(costo_promedio, 0) AS costo
         FROM stock WHERE id_producto = ? AND id_deposito = ?`,
        [item.id_producto, venta.id_deposito]
      );

      await conn.query(
        `INSERT INTO kardex (id_producto, id_deposito, id_tipo_movimiento, cantidad, costo_unitario,
          saldo_cantidad, saldo_costo, documento_tipo, documento_id, documento_numero, id_usuario, observaciones)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          item.id_producto, venta.id_deposito, tm.id_tipo_movimiento,
          item.cantidad, Number(nuevoStock?.costo ?? 0),
          Number(nuevoStock?.cant ?? 0), Number(nuevoStock?.costo ?? 0),
          'DEVOLUCION', id, venta.numero, req.user.id_usuario, 'Anulación de venta',
        ]
      );
    }

    // Revertir cobros registrados para esta venta
    const [cobrosExistentes] = await conn.query(
      `SELECT id_pago, monto, metodo_pago, id_sucursal FROM pagos_venta WHERE id_venta = ?`,
      [id]
    );

    for (const cobro of cobrosExistentes) {
      if (cobro.metodo_pago === 'EFECTIVO') {
        const [[arqueo]] = await conn.query(
          `SELECT a.id_arqueo FROM arqueos_caja a
           JOIN cajas c ON a.id_caja = c.id_caja
           WHERE a.id_usuario = ? AND a.estado = 'ABIERTA'
           ORDER BY a.fecha_apertura DESC LIMIT 1`,
          [req.user.id_usuario]
        );
        if (arqueo) {
          await conn.query(
            `UPDATE arqueos_caja SET monto_cierre_sistema = GREATEST(0, monto_cierre_sistema - ?) WHERE id_arqueo = ?`,
            [cobro.monto, arqueo.id_arqueo]
          );
        }
      }
    }

    // Eliminar cobros y resetear cuotas de esta venta
    await conn.query(`DELETE FROM pagos_venta WHERE id_venta = ?`, [id]);
    await conn.query(
      `UPDATE venta_cuotas SET monto_pagado = 0, estado = 'PENDIENTE' WHERE id_venta = ?`,
      [id]
    );

    // saldo_pendiente ya refleja lo que queda por cobrar; el resto fue cobrado y
    // su impacto en saldo_actual se deshizo al borrar los cobros arriba.
    // Revertir solo el saldo pendiente (deuda que nunca se pagó).
    await conn.query(
      `UPDATE clientes SET saldo_actual = GREATEST(0, saldo_actual - ?) WHERE id_cliente = ?`,
      [venta.saldo_pendiente, venta.id_cliente]
    );

    await conn.query(
      `UPDATE ventas SET estado = 'ANULADA', motivo_anulacion = ? WHERE id_venta = ?`,
      [motivo, id]
    );

    await conn.commit();
    await auditLog(req.user.id_usuario, 'ventas', id, 'UPDATE', getIp(req));
    res.json({ mensaje: 'Venta anulada correctamente' });
  } catch (err) {
    await conn.rollback().catch(() => {});
    if (err.message === 'SERIE_NO_DISPONIBLE') {
      return res.status(409).json({ mensaje: 'No se pudo liberar una de las series de esta venta, intentá de nuevo' });
    }
    if (err instanceof ApiError) return res.status(err.status).json({ mensaje: err.mensaje });
    console.error('[anularVenta]', err);
    res.status(500).json({ error: 'Error al anular venta' });
  } finally {
    conn.release();
  }
};

// ── Crear devolución ──────────────────────────────────────────────────────────

const crearDevolucion = async (req, res) => {
  try {
    const { id } = req.params;
    const { motivo, items = [] } = req.body;

    if (!items.length) return res.status(400).json({ mensaje: 'Debe incluir al menos un producto a devolver' });

    const [[venta]] = await db.promise().query(
      `SELECT id_venta, estado, id_deposito, id_cliente, numero, saldo_pendiente
       FROM ventas WHERE id_venta = ?`, [id]
    );
    if (!venta) return res.status(404).json({ mensaje: 'Venta no encontrada' });
    if (!['EMITIDA', 'PARCIAL', 'PAGADA'].includes(venta.estado)) {
      return res.status(400).json({ mensaje: 'Solo se puede devolver una venta emitida, parcial o pagada' });
    }

    const [detalleOriginal] = await db.promise().query(
      `SELECT id_producto, cantidad, precio_unitario FROM venta_detalle WHERE id_venta = ?`, [id]
    );
    const mapOriginal = Object.fromEntries(detalleOriginal.map(d => [d.id_producto, d]));

    let total = 0;
    for (const it of items) {
      const original = mapOriginal[it.id_producto];
      if (!original) return res.status(400).json({ mensaje: `Producto ${it.id_producto} no está en la venta` });
      if (Number(it.cantidad) > Number(original.cantidad)) {
        return res.status(400).json({ mensaje: `Cantidad a devolver excede la original para producto ${it.id_producto}` });
      }
      const precio = it.precio_unitario ?? original.precio_unitario;
      it._precio = precio;
      it._subtotal = +(Number(it.cantidad) * Number(precio)).toFixed(2);
      total += it._subtotal;
    }

    const tm = await tipoMov('DEVOLUCION_VTA');
    if (!tm) return res.status(500).json({ mensaje: 'Falta tipo_movimiento DEVOLUCION_VTA en la BD' });

    const numero = await generarNumero('DEV', 'devoluciones_venta');

    const [ins] = await db.promise().query(
      `INSERT INTO devoluciones_venta (numero, id_venta, id_deposito, motivo, total, estado, id_usuario)
       VALUES (?,?,?,?,?,?,?)`,
      [numero, id, venta.id_deposito, motivo ?? null, +total.toFixed(2), 'APROBADA', req.user.id_usuario]
    );
    const id_devolucion = ins.insertId;

    for (const it of items) {
      await db.promise().query(
        `INSERT INTO devolucion_venta_detalle (id_devolucion, id_producto, cantidad, precio_unitario, subtotal, motivo)
         VALUES (?,?,?,?,?,?)`,
        [id_devolucion, it.id_producto, it.cantidad, it._precio, it._subtotal, it.motivo ?? null]
      );

      // Reintegrar stock
      await db.promise().query(
        `INSERT INTO stock (id_producto, id_deposito, cantidad, costo_promedio, fecha_ult_movimiento)
         VALUES (?,?,?,0,NOW())
         ON DUPLICATE KEY UPDATE cantidad = cantidad + ?, fecha_ult_movimiento = NOW()`,
        [it.id_producto, venta.id_deposito, it.cantidad, it.cantidad]
      );

      const [[nuevoStock]] = await db.promise().query(
        `SELECT COALESCE(cantidad, 0) AS cant, COALESCE(costo_promedio, 0) AS costo
         FROM stock WHERE id_producto = ? AND id_deposito = ?`,
        [it.id_producto, venta.id_deposito]
      );

      // Registrar en kardex
      await db.promise().query(
        `INSERT INTO kardex (id_producto, id_deposito, id_tipo_movimiento, cantidad, costo_unitario,
          saldo_cantidad, saldo_costo, documento_tipo, documento_id, documento_numero, id_usuario, observaciones)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          it.id_producto, venta.id_deposito, tm.id_tipo_movimiento,
          it.cantidad, it._precio,
          Number(nuevoStock?.cant ?? 0), Number(nuevoStock?.costo ?? 0),
          'DEVOLUCION', id, venta.numero, req.user.id_usuario,
          motivo ? `Devolución: ${motivo}` : 'Devolución de venta',
        ]
      );
    }

    // Actualizar saldo y estado de la venta
    const totalDev = +total.toFixed(2);
    const nuevoSaldo = Math.max(0, Number(venta.saldo_pendiente) - totalDev);
    await db.promise().query(
      `UPDATE ventas SET saldo_pendiente = ?,
        estado = CASE WHEN ? <= 0 AND estado != 'BORRADOR' THEN 'DEVUELTA' ELSE estado END
       WHERE id_venta = ?`,
      [nuevoSaldo, nuevoSaldo, id]
    );

    // Reducir saldo del cliente
    await db.promise().query(
      `UPDATE clientes SET saldo_actual = GREATEST(0, saldo_actual - ?) WHERE id_cliente = ?`,
      [totalDev, venta.id_cliente]
    );

    await auditLog(req.user.id_usuario, 'devoluciones_venta', id_devolucion, 'INSERT', getIp(req));
    res.status(201).json({ id_devolucion, numero, mensaje: 'Devolución registrada y stock reintegrado' });
  } catch (err) {
    console.error('[crearDevolucion]', err);
    res.status(500).json({ error: 'Error al crear devolución' });
  }
};

// ── Aprobar devolución ────────────────────────────────────────────────────────

const aprobarDevolucion = async (req, res) => {
  try {
    const { id_devolucion } = req.params;

    const [[dev]] = await db.promise().query(
      `SELECT dv.*, v.id_cliente, v.numero AS venta_numero, v.saldo_pendiente, v.estado AS venta_estado
       FROM devoluciones_venta dv JOIN ventas v ON v.id_venta = dv.id_venta
       WHERE dv.id_devolucion = ?`, [id_devolucion]
    );
    if (!dev) return res.status(404).json({ mensaje: 'Devolución no encontrada' });
    if (dev.estado !== 'PENDIENTE') return res.status(400).json({ mensaje: 'Solo se puede aprobar una devolución pendiente' });

    const [detalle] = await db.promise().query(
      `SELECT * FROM devolucion_venta_detalle WHERE id_devolucion = ?`, [id_devolucion]
    );

    const tm = await tipoMov('DEVOLUCION_VTA');
    if (!tm) return res.status(500).json({ mensaje: 'Falta tipo_movimiento DEVOLUCION_VTA en la BD' });

    for (const item of detalle) {
      await db.promise().query(
        `INSERT INTO stock (id_producto, id_deposito, cantidad, costo_promedio, fecha_ult_movimiento)
         VALUES (?,?,?,0,NOW())
         ON DUPLICATE KEY UPDATE cantidad = cantidad + ?, fecha_ult_movimiento = NOW()`,
        [item.id_producto, dev.id_deposito, item.cantidad, item.cantidad]
      );

      const [[nuevoStock]] = await db.promise().query(
        `SELECT COALESCE(cantidad, 0) AS cant, COALESCE(costo_promedio, 0) AS costo
         FROM stock WHERE id_producto = ? AND id_deposito = ?`,
        [item.id_producto, dev.id_deposito]
      );

      await db.promise().query(
        `INSERT INTO kardex (id_producto, id_deposito, id_tipo_movimiento, cantidad, costo_unitario,
          saldo_cantidad, saldo_costo, documento_tipo, documento_id, documento_numero, id_usuario)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [
          item.id_producto, dev.id_deposito, tm.id_tipo_movimiento,
          item.cantidad, item.precio_unitario,
          Number(nuevoStock?.cant ?? 0), Number(nuevoStock?.costo ?? 0),
          'DEVOLUCION', dev.id_venta, dev.venta_numero, req.user.id_usuario,
        ]
      );
    }

    await db.promise().query(
      `UPDATE devoluciones_venta SET estado = 'APROBADA' WHERE id_devolucion = ?`, [id_devolucion]
    );

    const nuevoSaldo = Math.max(0, Number(dev.saldo_pendiente) - Number(dev.total));
    await db.promise().query(
      `UPDATE ventas SET saldo_pendiente = ?,
        estado = CASE WHEN ? <= 0 THEN 'DEVUELTA' ELSE estado END
       WHERE id_venta = ?`,
      [nuevoSaldo, nuevoSaldo, dev.id_venta]
    );

    await db.promise().query(
      `UPDATE clientes SET saldo_actual = GREATEST(0, saldo_actual - ?) WHERE id_cliente = ?`,
      [dev.total, dev.id_cliente]
    );

    await auditLog(req.user.id_usuario, 'devoluciones_venta', id_devolucion, 'UPDATE', getIp(req));
    res.json({ mensaje: 'Devolución aprobada y stock reintegrado' });
  } catch (err) {
    console.error('[aprobarDevolucion]', err);
    res.status(500).json({ error: 'Error al aprobar devolución' });
  }
};

// ── Rechazar devolución ───────────────────────────────────────────────────────

const rechazarDevolucion = async (req, res) => {
  try {
    const { id_devolucion } = req.params;
    const [[dev]] = await db.promise().query(`SELECT estado FROM devoluciones_venta WHERE id_devolucion = ?`, [id_devolucion]);
    if (!dev) return res.status(404).json({ mensaje: 'Devolución no encontrada' });
    if (dev.estado !== 'PENDIENTE') return res.status(400).json({ mensaje: 'Solo se puede rechazar una devolución pendiente' });
    await db.promise().query(`UPDATE devoluciones_venta SET estado = 'RECHAZADA' WHERE id_devolucion = ?`, [id_devolucion]);
    res.json({ mensaje: 'Devolución rechazada' });
  } catch (err) {
    console.error('[rechazarDevolucion]', err);
    res.status(500).json({ error: 'Error al rechazar devolución' });
  }
};

// ── Agregar producto rápido ───────────────────────────────────────────────────

const agregarProductoRapido = async (req, res) => {
  try {
    const { nombre, precio_publico, precio_real, precio_mayor, id_categoria, id_unidad, id_impuesto_default } = req.body;

    if (!nombre || precio_publico == null || precio_real == null || !id_categoria || !id_unidad) {
      return res.status(400).json({ mensaje: 'Nombre, precios, categoría y unidad son requeridos' });
    }

    const [[marca]] = await db.promise().query(`SELECT id_marca FROM marcas WHERE activo = 1 ORDER BY id_marca LIMIT 1`);
    if (!marca) return res.status(400).json({ mensaje: 'No hay marcas activas. Cree al menos una marca primero.' });

    const [[moneda]] = await db.promise().query(`SELECT id_moneda FROM monedas WHERE es_moneda_base = 1 LIMIT 1`);
    if (!moneda) return res.status(400).json({ mensaje: 'No hay moneda base configurada.' });

    const codigo_interno = `PROD-${Date.now()}`;

    const [ins] = await db.promise().query(
      `INSERT INTO productos
         (codigo_interno, id_marca, id_categoria, id_unidad, producto,
          precio_real, costo_logistica, costo_mcm, precio_publico, precio_mayor,
          id_moneda_costo, id_impuesto_default)
       VALUES (?,?,?,?,?,?,0,0,?,?,?,?)`,
      [
        codigo_interno, marca.id_marca, id_categoria, id_unidad, nombre,
        precio_real, precio_publico, precio_mayor ?? precio_publico,
        moneda.id_moneda, id_impuesto_default ?? null,
      ]
    );

    const [[prod]] = await db.promise().query(
      `SELECT p.*, m.nombre AS marca_nombre, c.nombre AS categoria_nombre,
              um.nombre AS unidad_nombre
       FROM productos p
       LEFT JOIN marcas m ON m.id_marca = p.id_marca
       LEFT JOIN categorias c ON c.id_categoria = p.id_categoria
       LEFT JOIN unidades_medida um ON um.id_unidad = p.id_unidad
       WHERE p.id_producto = ?`,
      [ins.insertId]
    );

    await auditLog(req.user.id_usuario, 'productos', ins.insertId, 'INSERT', getIp(req));
    res.status(201).json({ producto: prod, mensaje: 'Producto creado y listo para agregar' });
  } catch (err) {
    console.error('[agregarProductoRapido]', err);
    res.status(500).json({ error: 'Error al crear producto rápido' });
  }
};

// ── Datos para impresión ──────────────────────────────────────────────────────

const getTicket = async (req, res) => {
  try {
    const { id } = req.params;
    const [[venta]] = await db.promise().query(
      `SELECT v.*,
              c.razon_social AS cliente_razon, c.nombres AS cliente_nombres, c.apellidos AS cliente_apellidos,
              c.documento AS cliente_documento, c.tipo_documento,
              c.telefono AS cliente_telefono, c.celular AS cliente_celular,
              cd.direccion AS cliente_direccion, cd.ciudad AS cliente_ciudad,
              s.nombre AS sucursal_nombre, s.direccion AS sucursal_direccion, s.telefono AS sucursal_telefono,
              d.nombre AS deposito_nombre,
              mon.codigo AS moneda_codigo, mon.simbolo AS moneda_simbolo,
              CONCAT(uv.nombres,' ',uv.apellidos) AS vendedor_nombre,
              CONCAT(ur.nombres,' ',ur.apellidos) AS usuario_registro_nombre,
              e.razon_social AS empresa_razon, e.nombre_comercial AS empresa_comercial, e.nit AS empresa_nit,
              e.telefono AS empresa_telefono, e.direccion AS empresa_direccion
       FROM ventas v
       JOIN clientes   c   ON c.id_cliente   = v.id_cliente
       JOIN sucursales s   ON s.id_sucursal  = v.id_sucursal
       JOIN depositos  d   ON d.id_deposito  = v.id_deposito
       JOIN monedas    mon ON mon.id_moneda  = v.id_moneda
       JOIN usuarios   uv  ON uv.id_usuario  = v.id_vendedor
       LEFT JOIN usuarios ur ON ur.id_usuario = v.id_usuario_registro
       LEFT JOIN empresas e ON e.activo = 1
       LEFT JOIN cliente_direcciones cd ON cd.id_cliente = c.id_cliente AND cd.es_principal = 1
       WHERE v.id_venta = ?`, [id]
    );
    if (!venta) return res.status(404).json({ mensaje: 'Venta no encontrada' });

    const [detalle] = await db.promise().query(
      `SELECT vd.*, p.producto, p.codigo_interno,
              m.nombre AS marca, p.modelo, p.color, p.detalle AS producto_detalle, p.capacidad
       FROM venta_detalle vd
       JOIN productos p ON p.id_producto = vd.id_producto
       JOIN marcas    m ON m.id_marca    = p.id_marca
       WHERE vd.id_venta = ?`, [id]
    );

    const [pagos] = await db.promise().query(
      `SELECT id_pago, fecha, metodo_pago, monto, numero_referencia
       FROM pagos_venta WHERE id_venta = ? ORDER BY fecha`, [id]
    );

    res.json({ ...venta, detalle, pagos });
  } catch (err) {
    console.error('[getTicket]', err);
    res.status(500).json({ error: 'Error al obtener datos del ticket' });
  }
};

// ── Form-data para nueva venta ────────────────────────────────────────────────

const getFormData = async (req, res) => {
  try {
    const idSucursal = req.user.id_sucursal;
    const verTodasSucursales = req.ability.can('ver_todas', 'ventas') || req.ability.can('gestionar', 'sucursales');

    // Sucursales: si tiene alcance global → todas; si no → solo la propia
    let sucursales;
    if (verTodasSucursales) {
      [sucursales] = await db.promise().query(
        `SELECT id_sucursal, nombre, tipo FROM sucursales WHERE activo = 1 ORDER BY nombre`
      );
    } else {
      [sucursales] = await db.promise().query(
        `SELECT id_sucursal, nombre, tipo FROM sucursales WHERE id_sucursal = ? AND activo = 1`,
        [idSucursal]
      );
    }

    // Depósitos que permiten venta, de las sucursales visibles
    const idsSucursales = sucursales.map(s => s.id_sucursal);
    let depositos = [];
    if (idsSucursales.length) {
      [depositos] = await db.promise().query(
        `SELECT id_deposito, id_sucursal, nombre, tipo
         FROM depositos
         WHERE id_sucursal IN (?) AND permite_venta = 1 AND activo = 1
         ORDER BY nombre`,
        [idsSucursales]
      );
    }

    // Productos activos con precios. El buscador/filtros de VentaForm operan
    // sobre esta lista completa en el navegador (no hacen búsqueda lazy al
    // servidor), así que el límite debe cubrir todo el catálogo activo.
    const [productos] = await db.promise().query(
      `SELECT p.id_producto, p.codigo_interno, p.codigo_barras,
              p.producto, p.precio_publico, p.precio_mayor, p.precio_real,
              p.id_categoria, p.id_marca, p.id_impuesto_default, p.activo,
              p.imagen_url, p.modelo, p.color, p.detalle AS producto_detalle, p.capacidad,
              m.nombre AS marca
       FROM productos p
       JOIN marcas m ON m.id_marca = p.id_marca
       WHERE p.activo = 1
       ORDER BY p.producto
       LIMIT 1000`
    );

    // Monedas activas
    const [monedas] = await db.promise().query(
      `SELECT id_moneda, codigo, nombre, simbolo, decimales, es_moneda_base
       FROM monedas WHERE activo = 1 ORDER BY es_moneda_base DESC, nombre`
    );

    // Impuestos de venta
    const [impuestos] = await db.promise().query(
      `SELECT id_impuesto, codigo, nombre, porcentaje, tipo, es_default
       FROM impuestos WHERE activo = 1 AND tipo IN ('VENTA','AMBOS') ORDER BY porcentaje`
    );

    // Categorías activas (para producto rápido)
    const [categorias] = await db.promise().query(
      `SELECT id_categoria, nombre FROM categorias WHERE activo = 1 ORDER BY nombre`
    );

    // Unidades (para producto rápido)
    const [unidades] = await db.promise().query(
      `SELECT id_unidad, codigo, nombre FROM unidades_medida WHERE activo = 1 ORDER BY nombre`
    );

    // Promociones vigentes (con sus aplicaciones)
    const today = hoyLocal();
    const [promoRows] = await db.promise().query(
      `SELECT id_promocion, nombre, tipo_descuento, valor_descuento, aplica_a, fecha_inicio, fecha_fin
       FROM promociones
       WHERE activo = 1 AND fecha_inicio <= ? AND fecha_fin >= ?`,
      [today, today]
    );
    let promociones = promoRows;
    if (promoRows.length) {
      const ids = promoRows.map(p => p.id_promocion);
      const [aplics] = await db.promise().query(
        `SELECT id_promocion, id_producto, id_categoria, id_marca
         FROM promocion_producto WHERE id_promocion IN (?)`,
        [ids]
      );
      const aplicsMap = {};
      for (const a of aplics) {
        if (!aplicsMap[a.id_promocion]) aplicsMap[a.id_promocion] = [];
        aplicsMap[a.id_promocion].push({ id_producto: a.id_producto, id_categoria: a.id_categoria, id_marca: a.id_marca });
      }
      promociones = promoRows.map(p => ({ ...p, aplicaciones: aplicsMap[p.id_promocion] ?? [] }));
    }

    // Combos vigentes, con el detalle de productos que los componen
    const [comboRows] = await db.promise().query(
      `SELECT id_combo, codigo, nombre, descripcion, precio_combo, imagen_url
       FROM combos
       WHERE activo = 1
         AND (fecha_inicio IS NULL OR fecha_inicio <= ?)
         AND (fecha_fin IS NULL OR fecha_fin >= ?)
       ORDER BY nombre`,
      [today, today]
    );
    let combos = comboRows;
    if (comboRows.length) {
      const idsCombo = comboRows.map(c => c.id_combo);
      const [comboDet] = await db.promise().query(
        `SELECT cd.id_combo, cd.id_producto, cd.cantidad, p.producto AS producto_nombre
         FROM combo_detalle cd JOIN productos p ON p.id_producto = cd.id_producto
         WHERE cd.id_combo IN (?)`,
        [idsCombo]
      );
      const detCombosMap = {};
      for (const d of comboDet) {
        if (!detCombosMap[d.id_combo]) detCombosMap[d.id_combo] = [];
        detCombosMap[d.id_combo].push({ id_producto: d.id_producto, cantidad: d.cantidad, producto_nombre: d.producto_nombre });
      }
      combos = comboRows.map(c => ({ ...c, detalle: detCombosMap[c.id_combo] ?? [] }));
    }

    // Clientes activos
    const [clientes] = await db.promise().query(
      `SELECT id_cliente, codigo, tipo_cliente, tipo_documento, documento,
              razon_social, nombres, apellidos, permite_credito, limite_credito,
              saldo_actual, dias_credito, descuento_default
       FROM clientes WHERE activo = 1 ORDER BY razon_social, nombres`
    );

    // Vendedores: todos los usuarios activos (con % comisión para cálculo en tiempo real)
    const [vendedores] = await db.promise().query(
      `SELECT id_usuario, CONCAT(nombres, ' ', apellidos) AS nombre_completo, porcentaje_comision
       FROM usuarios WHERE activo = 1 ORDER BY nombres, apellidos`
    );

    res.json({ sucursales, depositos, productos, monedas, impuestos, categorias, unidades, promociones, combos, clientes, vendedores });
  } catch (err) {
    console.error('[getFormData]', err);
    res.status(500).json({ error: 'Error al obtener datos del formulario' });
  }
};

// ── Stock de un depósito específico ──────────────────────────────────────────

const getStockDeposito = async (req, res) => {
  try {
    const { id_deposito } = req.params;
    const [rows] = await db.promise().query(
      `SELECT id_producto, cantidad_disponible
       FROM stock
       WHERE id_deposito = ?`,
      [id_deposito]
    );
    const stockMap = {};
    for (const r of rows) stockMap[r.id_producto] = Number(r.cantidad_disponible);
    res.json({ stockMap });
  } catch (err) {
    console.error('[getStockDeposito]', err);
    res.status(500).json({ error: 'Error al obtener stock' });
  }
};


// ── Actualizar número de serie ────────────────────────────────────────────────

const actualizarSerie = async (req, res) => {
  try {
    const { id_detalle } = req.params;
    const { numero_serie, id_serie } = req.body;
    if (!numero_serie?.trim()) return res.status(400).json({ mensaje: 'El número de serie es requerido' });

    let idSerieNum = null;
    if (id_serie !== undefined && id_serie !== null) {
      idSerieNum = Number(id_serie);
      if (!Number.isInteger(idSerieNum) || idSerieNum <= 0) {
        return res.status(400).json({ mensaje: 'La serie elegida no es válida' });
      }
    }

    const [[det]] = await db.promise().query(
      `SELECT vd.id_detalle, vd.id_producto, vd.cantidad, v.id_deposito, v.estado AS venta_estado
       FROM venta_detalle vd JOIN ventas v ON v.id_venta = vd.id_venta
       WHERE vd.id_detalle = ?`, [id_detalle]
    );
    if (!det) return res.status(404).json({ mensaje: 'Detalle no encontrado' });

    // Enganchar una serie del inventario a esta línea solo tiene sentido en
    // una venta viva y en una línea de 1 unidad:
    //  - En una venta ANULADA/DEVUELTA la serie quedaría VENDIDA ligada a una
    //    venta muerta (anularVenta no puede volver a correr para liberarla),
    //    perdiendo la unidad del inventario para siempre.
    //  - Una fila de cantidad > 1 no corresponde a una sola unidad física.
    // Si la línea ya tenía otra unidad ligada, se libera (vuelve a EN_STOCK)
    // antes de ligar la nueva — ver más abajo.
    if (idSerieNum) {
      if (['ANULADA', 'DEVUELTA'].includes(det.venta_estado)) {
        return res.status(400).json({ mensaje: `No se puede asignar una serie a una venta ${det.venta_estado.toLowerCase()}` });
      }
      if (Number(det.cantidad) !== 1) {
        return res.status(400).json({ mensaje: 'Solo se puede asignar una serie a una línea de cantidad 1' });
      }
    }

    // Atómico: si hay id_serie, primero se intenta marcar vendida (validando
    // que sea del producto y depósito de esta línea, no solo EN_STOCK); el
    // texto de numero_serie recién se guarda si eso tuvo éxito, y se toma de
    // compra_detalle_series (el dato real), no del input del cliente -
    // evita que, si marcarVendida falla, el texto quede guardado en la base
    // (y se imprima en la factura) para una serie que nunca se vendió.
    const conn = await db.promise().getConnection();
    let numeroSerieFinal = numero_serie.trim();
    try {
      await conn.beginTransaction();

      if (idSerieNum) {
        // Lectura + chequeo de "qué tiene ligado ahora" dentro de la
        // transacción, con la fila de venta_detalle bloqueada, para que dos
        // asignaciones simultáneas a la misma línea no pisen una a la otra.
        await conn.query(`SELECT id_detalle FROM venta_detalle WHERE id_detalle = ? FOR UPDATE`, [id_detalle]);
        const [ligadasRows] = await conn.query(
          `SELECT id_serie FROM compra_detalle_series WHERE id_venta_detalle = ?`, [id_detalle]
        );
        const idSerieActual = ligadasRows[0]?.id_serie ?? null;

        if (idSerieActual !== idSerieNum) {
          // Si ya había otra unidad ligada a esta línea, se libera primero
          // (vuelve a EN_STOCK en el depósito de esta venta) para no dejar
          // dos unidades de inventario enganchadas a la misma línea.
          if (idSerieActual) {
            await productoSeries.revertirVenta(dbTx(conn), [idSerieActual], { id_deposito_destino: det.id_deposito });
          }
          await marcarVendidaValidada(conn, {
            idSerie: idSerieNum, idProducto: det.id_producto, idDeposito: det.id_deposito, idVentaDetalle: id_detalle,
          });
        }
        const [[serieRow]] = await conn.query(
          `SELECT numero_serie FROM compra_detalle_series WHERE id_serie = ?`, [idSerieNum]
        );
        numeroSerieFinal = serieRow?.numero_serie ?? numeroSerieFinal;
      }

      await conn.query(
        `UPDATE venta_detalle SET numero_serie = ? WHERE id_detalle = ?`,
        [numeroSerieFinal, id_detalle]
      );

      await conn.commit();
    } catch (err) {
      await conn.rollback().catch(() => {});
      if (err.message === 'SERIE_NO_DISPONIBLE') {
        return res.status(409).json({ mensaje: 'Esa serie ya no está disponible, volvé a elegir' });
      }
      if (err instanceof ApiError) return res.status(err.status).json({ mensaje: err.mensaje });
      throw err;
    } finally {
      conn.release();
    }

    await auditLog(req.user.id_usuario, 'venta_detalle', id_detalle, 'UPDATE', getIp(req));
    res.json({ numero_serie: numeroSerieFinal, mensaje: 'Número de serie guardado correctamente' });
  } catch (err) {
    console.error('[actualizarSerie]', err);
    res.status(500).json({ error: 'Error al guardar el número de serie' });
  }
};

// ── Series de una línea de venta ya emitida ──────────────────────────────────
//
// A diferencia de actualizarSerie (que maneja UNA serie por línea y solo
// acepta líneas de cantidad 1), estos dos endpoints permiten completar varias
// series en una línea de cantidad > 1 sin partirla: cada unidad se engancha
// como una fila de compra_detalle_series con id_venta_detalle, y
// venta_detalle.numero_serie queda como el texto de todas, separado por comas
// (para la factura y la impresión, que leen esa columna).

// Lee las series enganchadas a una línea y reescribe el texto de
// venta_detalle.numero_serie con todas ellas, en orden de id_serie.
// venta_detalle.numero_serie es varchar(255) y el servidor no corre en modo
// estricto: un texto más largo se guardaría cortado a la mitad de un número,
// sin error. Por eso el tope se valida acá y el llamador responde 400.
const LARGO_TEXTO_SERIES = 255;

async function refrescarTextoDeSeries(conn, id_detalle) {
  const [rows] = await conn.query(
    `SELECT numero_serie FROM compra_detalle_series
      WHERE id_venta_detalle = ? ORDER BY id_serie`,
    [id_detalle]
  );
  const texto = textoDeSeries(rows.map(r => r.numero_serie));
  if (texto && texto.length > LARGO_TEXTO_SERIES) throw new Error("TEXTO_SERIES_MUY_LARGO");
  const [[previo]] = await conn.query(
    `SELECT numero_serie FROM venta_detalle WHERE id_detalle = ?`, [id_detalle]
  );
  await conn.query(`UPDATE venta_detalle SET numero_serie = ? WHERE id_detalle = ?`, [texto, id_detalle]);
  return { texto, previo: previo?.numero_serie ?? null };
}

// Alcance de la venta, igual que getVenta: quien solo ve lo propio no puede
// tocar las series de la venta de otro vendedor, y quien ve su sucursal no
// puede tocar las de otra. Devuelve el mensaje de error, o null si puede.
function fueraDeAlcance(req, venta) {
  const verTodas    = req.ability.can('ver_todas',    'ventas');
  const verSucursal = req.ability.can('ver_sucursal', 'ventas');
  if (verTodas) return null;
  if (verSucursal) {
    return venta.id_sucursal === req.user.id_sucursal ? null : 'No tenés acceso a esta venta';
  }
  return venta.id_vendedor === req.user.id_usuario ? null : 'No tenés acceso a esta venta';
}

const agregarSerieAVentaDetalle = async (req, res) => {
  try {
    const { id_detalle } = req.params;
    const { numero_serie, id_serie } = req.body ?? {};

    let idSerieNum = null;
    if (id_serie !== undefined && id_serie !== null && id_serie !== '') {
      idSerieNum = Number(id_serie);
      if (!Number.isInteger(idSerieNum) || idSerieNum <= 0) {
        return res.status(400).json({ mensaje: 'La serie elegida no es válida' });
      }
    }
    const numero = typeof numero_serie === 'string' ? numero_serie.trim() : '';
    if (!idSerieNum && !numero) {
      return res.status(400).json({ mensaje: 'Escribí un número de serie o elegí una unidad del inventario' });
    }
    if (!idSerieNum && numero.length > 100) {
      return res.status(400).json({ mensaje: 'El número de serie no puede tener más de 100 caracteres' });
    }

    const conn = await db.promise().getConnection();
    try {
      await conn.beginTransaction();

      const [[det]] = await conn.query(
        `SELECT vd.id_detalle, vd.id_producto, vd.cantidad, v.id_deposito, v.estado AS venta_estado,
                v.id_sucursal, v.id_vendedor
         FROM venta_detalle vd JOIN ventas v ON v.id_venta = vd.id_venta
         WHERE vd.id_detalle = ? FOR UPDATE`, [id_detalle]
      );
      if (!det) {
        await conn.rollback().catch(() => {});
        return res.status(404).json({ mensaje: 'Detalle no encontrado' });
      }
      const sinAlcance = fueraDeAlcance(req, det);
      if (sinAlcance) {
        await conn.rollback().catch(() => {});
        return res.status(403).json({ mensaje: sinAlcance });
      }
      // En una venta ANULADA/DEVUELTA la unidad quedaría VENDIDA ligada a una
      // venta muerta (anularVenta ya corrió y no vuelve a correr), perdiéndose
      // del inventario para siempre.
      if (['ANULADA', 'DEVUELTA'].includes(det.venta_estado)) {
        await conn.rollback().catch(() => {});
        return res.status(400).json({ mensaje: `No se puede asignar una serie a una venta ${det.venta_estado.toLowerCase()}` });
      }

      const [yaRows] = await conn.query(
        `SELECT id_serie FROM compra_detalle_series WHERE id_venta_detalle = ?`, [id_detalle]
      );
      if (cupoDeLinea(det.cantidad, yaRows.length) <= 0) {
        await conn.rollback().catch(() => {});
        return res.status(400).json({ mensaje: 'Ya hay una serie por cada unidad de esta línea' });
      }

      let idSerieFinal = idSerieNum;
      if (!idSerieFinal) {
        try {
          ({ id_serie: idSerieFinal } = await productoSeries.resolverSerieEscrita(conn, {
            id_producto: det.id_producto, id_deposito: det.id_deposito,
            numero_serie: numero, id_usuario: req.user.id_usuario,
          }));
        } catch (err) {
          err.numero = numero;
          const mensaje = mensajeDeSerieEscrita(err);
          if (mensaje) {
            await conn.rollback().catch(() => {});
            return res.status(400).json({ mensaje });
          }
          throw err;
        }
      }
      if (yaRows.some(r => r.id_serie === idSerieFinal)) {
        await conn.rollback().catch(() => {});
        return res.status(400).json({ mensaje: 'Esa serie ya está en esta línea' });
      }

      await marcarVendidaValidada(conn, {
        idSerie: idSerieFinal, idProducto: det.id_producto,
        idDeposito: det.id_deposito, idVentaDetalle: id_detalle,
      });
      const { texto: numeroSerie, previo } = await refrescarTextoDeSeries(conn, id_detalle);
      // El texto viejo cargado a mano (sin unidades detrás) se pierde al
      // reescribir la columna: queda guardado en la auditoría.
      const pisoTextoViejo = Boolean(previo) && yaRows.length === 0;

      await conn.commit();
      if (pisoTextoViejo) {
        await auditLogConPrevio(req.user.id_usuario, 'venta_detalle', id_detalle, 'UPDATE', getIp(req),
          { numero_serie: previo });
      } else {
        await auditLog(req.user.id_usuario, 'venta_detalle', id_detalle, 'UPDATE', getIp(req));
      }
      return res.status(201).json({
        id_serie: idSerieFinal, numero_serie: numeroSerie,
        mensaje: 'Número de serie agregado correctamente',
      });
    } catch (err) {
      await conn.rollback().catch(() => {});
      if (err.message === 'SERIE_NO_DISPONIBLE') {
        return res.status(409).json({ mensaje: 'Esa serie ya no está disponible, volvé a elegir' });
      }
      if (err.message === 'TEXTO_SERIES_MUY_LARGO') {
        return res.status(400).json({ mensaje: 'No entran más números de serie en esta línea: el texto de la factura llegó al límite' });
      }
      if (err instanceof ApiError) return res.status(err.status).json({ mensaje: err.mensaje });
      throw err;
    } finally {
      conn.release();
    }
  } catch (err) {
    console.error('[agregarSerieAVentaDetalle]', err);
    res.status(500).json({ error: 'Error al agregar el número de serie' });
  }
};

const quitarSerieDeVentaDetalle = async (req, res) => {
  try {
    const { id_detalle, idSerie } = req.params;
    const idSerieNum = Number(idSerie);
    if (!Number.isInteger(idSerieNum) || idSerieNum <= 0) {
      return res.status(400).json({ mensaje: 'La serie elegida no es válida' });
    }

    const conn = await db.promise().getConnection();
    try {
      await conn.beginTransaction();

      const [[det]] = await conn.query(
        `SELECT vd.id_detalle, v.id_deposito, v.estado AS venta_estado,
                v.id_sucursal, v.id_vendedor
         FROM venta_detalle vd JOIN ventas v ON v.id_venta = vd.id_venta
         WHERE vd.id_detalle = ? FOR UPDATE`, [id_detalle]
      );
      if (!det) {
        await conn.rollback().catch(() => {});
        return res.status(404).json({ mensaje: 'Detalle no encontrado' });
      }
      const sinAlcance = fueraDeAlcance(req, det);
      if (sinAlcance) {
        await conn.rollback().catch(() => {});
        return res.status(403).json({ mensaje: sinAlcance });
      }
      if (['ANULADA', 'DEVUELTA'].includes(det.venta_estado)) {
        await conn.rollback().catch(() => {});
        return res.status(400).json({ mensaje: `No se puede sacar una serie de una venta ${det.venta_estado.toLowerCase()}` });
      }

      const [[serie]] = await conn.query(
        `SELECT id_serie FROM compra_detalle_series
         WHERE id_serie = ? AND id_venta_detalle = ?`,
        [idSerieNum, id_detalle]
      );
      if (!serie) {
        await conn.rollback().catch(() => {});
        return res.status(404).json({ mensaje: 'Esa serie no está en esta línea' });
      }

      // La unidad se desengancha y vuelve al stock del depósito de la venta;
      // nunca se borra. No hay forma de distinguir una unidad nacida al
      // escribir el número acá de una que el usuario cargó a mano en el
      // inventario (las dos quedan origen=MANUAL sin id_detalle de compra), y
      // borrar la segunda sería perder una unidad real sin aviso ni vuelta
      // atrás. Un número tipeado mal queda como una unidad EN_STOCK visible en
      // el inventario, que se puede corregir desde ahí.
      await productoSeries.revertirVenta(dbTx(conn), [idSerieNum], { id_deposito_destino: det.id_deposito });
      const { texto: numeroSerie } = await refrescarTextoDeSeries(conn, id_detalle);

      await conn.commit();
      await auditLog(req.user.id_usuario, 'venta_detalle', id_detalle, 'UPDATE', getIp(req));
      return res.json({ numero_serie: numeroSerie, mensaje: 'Número de serie quitado correctamente' });
    } catch (err) {
      await conn.rollback().catch(() => {});
      if (err instanceof ApiError) return res.status(err.status).json({ mensaje: err.mensaje });
      throw err;
    } finally {
      conn.release();
    }
  } catch (err) {
    console.error('[quitarSerieDeVentaDetalle]', err);
    res.status(500).json({ error: 'Error al quitar el número de serie' });
  }
};

// ── Subir imagen de número de serie ──────────────────────────────────────────

const subirImagenSerie = async (req, res) => {
  try {
    const { id_detalle } = req.params;
    if (!req.file) return res.status(400).json({ mensaje: 'No se recibió archivo' });

    const [[det]] = await db.promise().query(
      `SELECT vd.id_detalle, v.id_venta FROM venta_detalle vd
       JOIN ventas v ON v.id_venta = vd.id_venta
       WHERE vd.id_detalle = ?`, [id_detalle]
    );
    if (!det) return res.status(404).json({ mensaje: 'Detalle no encontrado' });

    const url = `/uploads/series/${req.file.filename}`;
    await db.promise().query(
      `UPDATE venta_detalle SET imagen_serie_url = ? WHERE id_detalle = ?`,
      [url, id_detalle]
    );
    await auditLog(req.user.id_usuario, 'venta_detalle', id_detalle, 'UPDATE', getIp(req));
    res.json({ imagen_serie_url: url, mensaje: 'Imagen de serie subida correctamente' });
  } catch (err) {
    console.error('[subirImagenSerie]', err);
    res.status(500).json({ error: 'Error al subir imagen de serie' });
  }
};

module.exports = {
  getVentas, getVenta, getPreview,
  getFormData, getStockDeposito,
  createVenta, updateVenta, actualizarObservaciones, emitirVenta,
  registrarCobro, anularCobro,
  anularVenta,
  crearDevolucion, aprobarDevolucion, rechazarDevolucion,
  agregarProductoRapido,
  getTicket,
  actualizarSerie,
  agregarSerieAVentaDetalle,
  quitarSerieDeVentaDetalle,
  subirImagenSerie,
  generarCuotasVenta,
};

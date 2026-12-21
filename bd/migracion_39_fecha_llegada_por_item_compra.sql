-- ============================================================================
-- Migración 39: fecha de llegada estimada por ítem de compra
-- ============================================================================
-- Contexto: una compra puede tener varios productos que llegan en fechas
-- distintas. Hasta ahora sólo existía `compras.fecha_estim_llegada`, una única
-- fecha para todo el pedido, así que no había dónde anotar que al FRIGOBAR le
-- falta 1 unidad que llega el 10/01 y que los 20 REFRIGERADOR llegan el 03/02.
--
-- Esta migración agrega esa fecha a nivel de ítem. El encabezado sigue
-- existiendo y se usa como valor por defecto / referencia general.
-- ============================================================================

ALTER TABLE compra_detalle
  ADD COLUMN fecha_estim_llegada DATE NULL
  COMMENT 'Fecha estimada de llegada de lo que todavía está pendiente de este ítem'
  AFTER cantidad_recibida;

-- Sembrar los ítems existentes con la fecha del encabezado, para que las
-- compras ya cargadas no queden sin ninguna referencia de llegada.
UPDATE compra_detalle cd
  JOIN compras c ON c.id_compra = cd.id_compra
   SET cd.fecha_estim_llegada = c.fecha_estim_llegada
 WHERE c.fecha_estim_llegada IS NOT NULL
   AND cd.cantidad_recibida < cd.cantidad;

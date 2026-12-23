-- Migración 41: el MCM pasa a incluir el bono del vendedor.
--
--   MCM = precio_real + costo_logistica + bono
--
-- Hasta ahora era precio_real + costo_logistica, y el bono se descontaba por
-- separado al calcular la utilidad en el frontend. Con este cambio el bono
-- queda adentro del MCM y la utilidad deja de restarlo aparte, de modo que su
-- valor no cambia para ningún producto.
--
-- `productos.costo_total` y `productos.utilidad` son columnas generadas a
-- partir de `costo_mcm`, así que se actualizan solas.
--
-- NO se tocan `precio_mayor` ni `precio_publico`: subir un precio de venta es
-- una decisión comercial, no parte de esta corrección de fórmula.

-- ── Respaldo, con marca de cuáles seguían la fórmula vieja ───────────────────
-- Los que quedan con coincidia_formula_vieja = 0 tenían el MCM ajustado a mano
-- y conviene revisarlos después.
DROP TABLE IF EXISTS productos_mcm_respaldo_41;

CREATE TABLE productos_mcm_respaldo_41 AS
SELECT
  id_producto,
  precio_real,
  costo_logistica,
  bono,
  costo_mcm,
  precio_mayor,
  CASE WHEN ABS(costo_mcm - (precio_real + costo_logistica)) < 0.01
       THEN 1 ELSE 0 END AS coincidia_formula_vieja
FROM productos;

ALTER TABLE productos_mcm_respaldo_41
  ADD PRIMARY KEY (id_producto);

-- ── Recálculo ───────────────────────────────────────────────────────────────
UPDATE productos
   SET costo_mcm = ROUND(precio_real + costo_logistica + bono, 2);

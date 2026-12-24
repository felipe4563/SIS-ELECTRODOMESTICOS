-- Migración 42: poder buscar una unidad por su número de serie, y guardar
-- varias series en una misma línea de venta.
--
-- Dos cambios, uno por cada mitad del proyecto.
--
-- ── 1. Índice para buscar por número ────────────────────────────────────────
-- `compra_detalle_series` ya tiene un índice único, pero es
-- (id_producto, numero_serie): empieza por el producto, así que no sirve para
-- buscar por el número solo — que es exactamente lo que hace la pantalla
-- nueva, porque quien trae un aparato tiene la chapita, no el id del producto.
-- Son 671 filas hoy, así que todavía no duele, pero sí va a doler.
--
-- ── 2. La columna de la venta tiene que entrar más texto ────────────────────
-- `venta_detalle.numero_serie` es el texto que se imprime en la factura, el
-- PDF y la térmica. Mientras cada fila guardaba una sola serie, 80 caracteres
-- alcanzaban. Desde ahora una fila puede tener varias unidades colgadas y ese
-- texto es la lista separada por coma: con un número de 27 caracteres (el más
-- largo que hay hoy) ya se desborda en la tercera. Además una serie sola
-- admite 100 caracteres en `compra_detalle_series`, así que 80 nunca estuvo
-- bien dimensionado.
--
-- Ninguno de los dos cambios toca datos: solo estructura.

CREATE INDEX idx_cds_numero_serie ON compra_detalle_series (numero_serie);

ALTER TABLE venta_detalle MODIFY COLUMN numero_serie VARCHAR(255) NULL;

-- ─────────────────────────────────────────────────────────────────────────────
-- Migración 40 — Fecha estimada de llegada por ítem de transferencia
--
-- Una transferencia puede llegar en tandas: de 30 unidades solicitadas llegan
-- 10 y el resto viene después. Hasta ahora no había dónde anotar cuándo se
-- espera lo que falta — igual que pasaba en compras antes de la migración 39.
--
-- La fecha es por ítem y se refiere a TODO lo que todavía no llegó
-- (cantidad_enviada - cantidad_recibida), sin distinguir si el origen ya lo
-- despachó o no. Es un solo dato que se va actualizando, no un cronograma.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE transferencia_detalle
  ADD COLUMN fecha_estim_llegada DATE NULL
  COMMENT 'Fecha estimada de llegada de lo que todavía está pendiente de este ítem'
  AFTER cantidad_recibida;

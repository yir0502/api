-- Trazabilidad exacta de acumulacion y canje de monedero por pedido
ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS monedero_ganado numeric(10,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS fecha_promo_canjeada timestamptz DEFAULT NULL;

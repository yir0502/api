-- Migración 007: Ubicación GPS exacta en clientes y pedidos
-- Permite almacenar latitud/longitud capturadas desde el dispositivo móvil
-- o extraídas de enlaces de Google Maps, con fallback seguro si aún no se ejecuta.

ALTER TABLE public.clientes
  ADD COLUMN IF NOT EXISTS latitud double precision null
    check (latitud is null or (latitud >= -90 and latitud <= 90)),
  ADD COLUMN IF NOT EXISTS longitud double precision null
    check (longitud is null or (longitud >= -180 and longitud <= 180)),
  ADD COLUMN IF NOT EXISTS ubicacion_actualizada_at timestamptz null;

ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS entrega_lat double precision null
    check (entrega_lat is null or (entrega_lat >= -90 and entrega_lat <= 90)),
  ADD COLUMN IF NOT EXISTS entrega_lng double precision null
    check (entrega_lng is null or (entrega_lng >= -180 and entrega_lng <= 180));

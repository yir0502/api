-- Migración 008: Ubicación GPS y dirección en sucursales
-- Permite calcular distancia real y tiempo estimado en moto desde cada sucursal
-- hacia la ubicación de cada cliente, con fallback seguro si aún no se ejecuta.

ALTER TABLE public.sucursales
  ADD COLUMN IF NOT EXISTS direccion text null
    check (direccion is null or char_length(btrim(direccion)) <= 240),
  ADD COLUMN IF NOT EXISTS latitud double precision null
    check (latitud is null or (latitud >= -90 and latitud <= 90)),
  ADD COLUMN IF NOT EXISTS longitud double precision null
    check (longitud is null or (longitud >= -180 and longitud <= 180));

-- Asegura que el DEFAULT de movimientos.fecha use la fecha de Mexico (America/Mexico_City) en vez de CURRENT_DATE (UTC)
ALTER TABLE public.movimientos
  ALTER COLUMN fecha SET DEFAULT (now() AT TIME ZONE 'America/Mexico_City')::date;

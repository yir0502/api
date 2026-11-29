create table if not exists public.servicios (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  nombre text not null check (char_length(btrim(nombre)) between 1 and 80),
  variante text null check (variante is null or char_length(btrim(variante)) between 1 and 60),
  categoria text not null default 'otros' check (categoria in ('por_kilo', 'cobijas', 'calzado', 'otros')),
  tipo_cobro text not null default 'pieza' check (tipo_cobro in ('kg', 'pieza', 'par')),
  precio numeric(10, 2) not null default 0 check (precio >= 0),
  minimo_kg numeric(6, 2) null check (minimo_kg is null or minimo_kg > 0),
  icono text not null default 'local_laundry_service' check (char_length(btrim(icono)) between 1 and 40),
  orden integer not null default 0 check (orden >= 0),
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_servicios_org_nombre_variante
  on public.servicios (org_id, lower(btrim(nombre)), coalesce(lower(btrim(variante)), ''));

create index if not exists idx_servicios_org_activo_orden
  on public.servicios (org_id, activo, categoria, orden, nombre);

create or replace function public.set_servicios_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_servicios_updated_at on public.servicios;

create trigger trg_servicios_updated_at
  before update on public.servicios
  for each row
  execute function public.set_servicios_updated_at();

alter table public.servicios enable row level security;

drop policy if exists servicios_org_isolation on public.servicios;

create policy servicios_org_isolation
  on public.servicios
  for all
  using (
    exists (
      select 1
      from public.organizacion_miembros om
      where om.org_id = servicios.org_id
        and om.user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from public.organizacion_miembros om
      where om.org_id = servicios.org_id
        and om.user_id = auth.uid()
    )
  );

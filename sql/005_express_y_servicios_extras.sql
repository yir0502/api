-- Reglas de Servicio Express por categoria + excepciones por servicio + catalogo de Servicios Extra

create table if not exists public.servicio_express_reglas (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  categoria text not null check (categoria in ('por_kilo', 'cobijas', 'calzado', 'otros')),
  activo boolean not null default false,
  cargo_extra numeric(10, 2) not null default 0 check (cargo_extra >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_servicio_express_reglas_org_cat unique (org_id, categoria)
);

create index if not exists idx_servicio_express_reglas_org_id
  on public.servicio_express_reglas (org_id);

create or replace function public.set_servicio_express_reglas_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_servicio_express_reglas_updated_at on public.servicio_express_reglas;

create trigger trg_servicio_express_reglas_updated_at
  before update on public.servicio_express_reglas
  for each row
  execute function public.set_servicio_express_reglas_updated_at();

alter table public.servicio_express_reglas enable row level security;

drop policy if exists servicio_express_reglas_org_isolation on public.servicio_express_reglas;

create policy servicio_express_reglas_org_isolation
  on public.servicio_express_reglas
  for all
  using (
    exists (
      select 1
      from public.organizacion_miembros om
      where om.org_id = servicio_express_reglas.org_id
        and om.user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from public.organizacion_miembros om
      where om.org_id = servicio_express_reglas.org_id
        and om.user_id = auth.uid()
    )
  );

alter table public.servicios
  add column if not exists express_modo text not null default 'heredar'
    check (express_modo in ('heredar', 'personalizado', 'no_aplica')),
  add column if not exists express_cargo numeric(10, 2) null
    check (express_cargo is null or express_cargo >= 0);

create table if not exists public.servicios_extras (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  nombre text not null check (char_length(btrim(nombre)) between 1 and 80),
  descripcion text null check (descripcion is null or char_length(btrim(descripcion)) <= 160),
  tipo_cobro text not null default 'fijo' check (tipo_cobro in ('fijo', 'kg')),
  precio numeric(10, 2) not null default 0 check (precio >= 0),
  icono text not null default 'auto_awesome' check (char_length(btrim(icono)) between 1 and 40),
  orden integer not null default 0 check (orden >= 0),
  activo boolean not null default true,
  disponible_cliente boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_servicios_extras_org_nombre
  on public.servicios_extras (org_id, lower(btrim(nombre)));

create index if not exists idx_servicios_extras_org_activo
  on public.servicios_extras (org_id, activo, disponible_cliente, orden, nombre);

create or replace function public.set_servicios_extras_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_servicios_extras_updated_at on public.servicios_extras;

create trigger trg_servicios_extras_updated_at
  before update on public.servicios_extras
  for each row
  execute function public.set_servicios_extras_updated_at();

alter table public.servicios_extras enable row level security;

drop policy if exists servicios_extras_org_isolation on public.servicios_extras;

create policy servicios_extras_org_isolation
  on public.servicios_extras
  for all
  using (
    exists (
      select 1
      from public.organizacion_miembros om
      where om.org_id = servicios_extras.org_id
        and om.user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from public.organizacion_miembros om
      where om.org_id = servicios_extras.org_id
        and om.user_id = auth.uid()
    )
  );

alter table public.pedidos
  add column if not exists kilos_base numeric(8, 2) null check (kilos_base is null or kilos_base >= 0),
  add column if not exists extras_aplicados jsonb not null default '[]'::jsonb
    check (jsonb_typeof(extras_aplicados) = 'array');

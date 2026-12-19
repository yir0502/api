-- Servicio a domicilio, ventana de edicion por etapa para clientes y direccion de entrega por pedido

alter table public.servicios_extras
  add column if not exists etapa_limite_cliente text not null default 'recibido'
    check (etapa_limite_cliente in ('recibido', 'listo')),
  add column if not exists requiere_direccion boolean not null default false;

alter table public.pedidos
  add column if not exists direccion_entrega text null
    check (direccion_entrega is null or char_length(btrim(direccion_entrega)) <= 240);

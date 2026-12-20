import { z } from 'zod';

export const MovimientoSchema = z.object({
  body: z.object({
    tipo: z.enum(['ingreso', 'egreso']),
    monto: z.number().positive(),
    sucursal_id: z.string().uuid().optional().nullable(),
    categoria_id: z.string().uuid().optional().nullable(),
    pedido_id: z.string().uuid().optional().nullable(),
    fecha: z.string().optional(),
    metodo_pago: z.string().optional().nullable(),
    nota: z.string().optional().nullable(),
  })
});

export const MovimientoUpdateSchema = z.object({
  body: MovimientoSchema.shape.body.partial()
});

export const MetodoPagoSchema = z.enum(['efectivo', 'transferencia', 'tarjeta', 'mercado_pago', 'otro']);
export const LatitudSchema = z.number().min(-90).max(90).optional().nullable();
export const LongitudSchema = z.number().min(-180).max(180).optional().nullable();

const PedidoExtraAplicadoSchema = z.object({
  id: z.string().min(1).max(80),
  nombre: z.string().trim().min(1).max(120),
  tipo_cobro: z.enum(['fijo', 'kg']),
  precio_unitario: z.number().min(0),
  cantidad_kg: z.number().min(0).optional().nullable(),
  monto: z.number().min(0),
  requiere_direccion: z.boolean().optional(),
  origen: z.enum(['admin', 'cliente']).optional(),
  agregado_at: z.string().optional().nullable(),
});

export const PedidoSchema = z.object({
  body: z.object({
    cliente_id: z.string().uuid().optional().nullable(),
    sucursal_id: z.string().uuid().optional().nullable(),
    descripcion: z.string().optional().nullable(),
    fecha_entrega_estimada: z.string().optional().nullable(),
    monto_total: z.number().min(0),
    saldo_pendiente: z.number().min(0),
    descuento_aplicado: z.number().min(0).optional().default(0),
    registrar_pago: z.boolean().optional(),
    metodo_pago: MetodoPagoSchema.optional().nullable(),
    categoria_ingreso_id: z.string().uuid().optional().nullable(),
    omitir_whatsapp: z.boolean().optional(),
    kilos_base: z.number().min(0).optional().nullable(),
    extras_aplicados: z.array(PedidoExtraAplicadoSchema).optional(),
    direccion_entrega: z.string().trim().max(240).optional().nullable(),
    entrega_lat: LatitudSchema,
    entrega_lng: LongitudSchema,
  })
});

export const PedidoUpdateSchema = z.object({
  body: z.object({
    estado: z.enum(['pendiente', 'recibido', 'lavando', 'secando', 'doblando', 'listo', 'entregado', 'cancelado', 'en_proceso']).optional(),
    descripcion: z.string().optional().nullable(),
    monto_total: z.number().min(0).optional(),
    saldo_pendiente: z.number().min(0).optional(),
    descuento_aplicado: z.number().min(0).optional(),
    fecha_entrega_estimada: z.string().optional().nullable(),
    sucursal_id: z.string().uuid().optional().nullable(),
    monto_cobrado: z.number().min(0).optional(),
    metodo_pago: MetodoPagoSchema.optional().nullable(),
    categoria_ingreso_id: z.string().uuid().optional().nullable(),
    omitir_whatsapp: z.boolean().optional(),
    kilos_base: z.number().min(0).optional().nullable(),
    extras_aplicados: z.array(PedidoExtraAplicadoSchema).optional(),
    direccion_entrega: z.string().trim().max(240).optional().nullable(),
    entrega_lat: LatitudSchema,
    entrega_lng: LongitudSchema,
    guardar_ubicacion_cliente: z.boolean().optional(),
  })
});

export const ClienteSchema = z.object({
  body: z.object({
    nombre: z.string().min(2),
    telefono: z.string().min(10),
    email: z.string().email().optional().nullable().or(z.literal('')),
    direccion: z.string().optional().nullable(),
    latitud: LatitudSchema,
    longitud: LongitudSchema,
    ubicacion_actualizada_at: z.string().optional().nullable(),
    permite_whatsapp: z.boolean().optional(),
    frecuencia_recordatorio: z.number().int().min(0).optional(),
    fecha_ultima_promo: z.string().optional().nullable(),
    ultimo_recordatorio_at: z.string().optional().nullable(),
    invitaciones_enviadas: z.number().int().min(0).optional(),
    monedero: z.number().min(0).max(50).optional(),
    apto_promociones: z.boolean().optional().default(false),
  })
});

export const ClienteUpdateSchema = z.object({
  body: ClienteSchema.shape.body.partial()
});

export const CategoriaServicioSchema = z.enum(['por_kilo', 'cobijas', 'calzado', 'otros']);

export const TipoCobroServicioSchema = z.enum(['kg', 'pieza', 'par']);

export const ExpressModoSchema = z.enum(['heredar', 'personalizado', 'no_aplica']);

export const TipoCobroExtraSchema = z.enum(['fijo', 'kg']);
export const EtapaLimiteExtraSchema = z.enum(['recibido', 'listo']);

const ServicioBodySchema = z.object({
  nombre: z.string().trim().min(1).max(80),
  variante: z.string().trim().max(60).optional().nullable(),
  categoria: CategoriaServicioSchema,
  tipo_cobro: TipoCobroServicioSchema,
  precio: z.number().min(0),
  minimo_kg: z.number().positive().optional().nullable(),
  icono: z.string().trim().min(1).max(40).optional(),
  orden: z.number().int().min(0).optional(),
  activo: z.boolean().optional(),
  express_modo: ExpressModoSchema.optional(),
  express_cargo: z.number().min(0).optional().nullable(),
});

export const ServicioSchema = z.object({
  body: ServicioBodySchema,
});

export const ServicioUpdateSchema = z.object({
  body: ServicioBodySchema.partial(),
});

export const ExpressReglasUpdateSchema = z.object({
  body: z.object({
    reglas: z
      .array(
        z.object({
          categoria: CategoriaServicioSchema,
          activo: z.boolean(),
          cargo_extra: z.number().min(0),
        })
      )
      .min(1)
      .max(10),
  }),
});

const ServicioExtraBodySchema = z.object({
  nombre: z.string().trim().min(1).max(80),
  descripcion: z.string().trim().max(160).optional().nullable(),
  tipo_cobro: TipoCobroExtraSchema,
  precio: z.number().min(0),
  icono: z.string().trim().min(1).max(40).optional(),
  orden: z.number().int().min(0).optional(),
  activo: z.boolean().optional(),
  disponible_cliente: z.boolean().optional(),
  etapa_limite_cliente: EtapaLimiteExtraSchema.optional(),
  requiere_direccion: z.boolean().optional(),
});

export const ServicioExtraSchema = z.object({
  body: ServicioExtraBodySchema,
});

export const ServicioExtraUpdateSchema = z.object({
  body: ServicioExtraBodySchema.partial(),
});

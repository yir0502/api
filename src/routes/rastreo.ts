import { Router } from 'express';
import { supabaseAdmin } from '../lib/supabase';
import { escapeLike } from '../lib/validate';
import { LealtadService } from '../services/lealtad.service';
import {
  PedidoExtraAplicado,
  ServiciosExtrasService,
  calcularMontoExtra,
  esErrorTablaOColumnaFaltante,
  extraerKilosDeDescripcion,
  normalizarExtrasAplicados,
  reconciliarDescripcionConExtras,
} from '../services/servicios-extras.service';

const r = Router();

const ORG_ID_PATTERN = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SELECT_PEDIDO_RASTREO_BASE = `
  id, org_id, folio, estado, descripcion, monto_total, saldo_pendiente,
  fecha_entrega_estimada, descuento_aplicado, promo_canjeada,
  clientes(id, nombre, apto_promociones, monedero, contador_servicios)
`;
const SELECT_PEDIDO_RASTREO_EXT = `
  id, org_id, folio, estado, descripcion, monto_total, saldo_pendiente,
  fecha_entrega_estimada, descuento_aplicado, promo_canjeada,
  kilos_base, extras_aplicados,
  clientes(id, nombre, apto_promociones, monedero, contador_servicios)
`;

interface ClienteRastreoRow {
  id: string;
  nombre: string | null;
  apto_promociones: boolean | null;
  monedero: number | string | null;
  contador_servicios: number | string | null;
}

interface PedidoRastreoRow {
  id: string;
  org_id: string;
  folio: string;
  estado: string;
  descripcion: string | null;
  monto_total: number;
  saldo_pendiente: number;
  fecha_entrega_estimada: string | null;
  descuento_aplicado: number | null;
  promo_canjeada: boolean | null;
  kilos_base?: number | string | null;
  extras_aplicados?: unknown;
  clientes: ClienteRastreoRow | ClienteRastreoRow[] | null;
}

class HttpStatusError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function round2(valor: number): number {
  const redondeado = Math.round(valor * 100) / 100;
  return redondeado === 0 ? 0 : redondeado;
}

async function resolverOrgPorFolioUnico(folioRaw: string): Promise<string> {
  const folioNorm = folioRaw.trim();
  if (!folioNorm) {
    throw new HttpStatusError(400, 'Folio inválido');
  }

  const { data, error } = await supabaseAdmin
    .from('pedidos')
    .select('org_id')
    .ilike('folio', escapeLike(folioNorm))
    .limit(2);

  if (error) throw error;
  if (!data || data.length === 0) {
    throw new HttpStatusError(404, 'Pedido no encontrado');
  }

  const orgIdsUnicos = Array.from(
    new Set(data.map((row: { org_id: string }) => row.org_id).filter(Boolean))
  );

  if (orgIdsUnicos.length > 1) {
    throw new HttpStatusError(409, 'Enlace ambiguo. Solicita en sucursal el enlace actualizado de tu pedido.');
  }

  return orgIdsUnicos[0];
}

async function buscarPedidoRastreo(orgId: string, folioNorm: string): Promise<PedidoRastreoRow | null> {
  const first = await supabaseAdmin
    .from('pedidos')
    .select(SELECT_PEDIDO_RASTREO_EXT)
    .eq('org_id', orgId.toLowerCase())
    .ilike('folio', escapeLike(folioNorm))
    .maybeSingle();

  let data: unknown = first.data;
  let error = first.error;

  if (error && esErrorTablaOColumnaFaltante(error)) {
    const fallback = await supabaseAdmin
      .from('pedidos')
      .select(SELECT_PEDIDO_RASTREO_BASE)
      .eq('org_id', orgId.toLowerCase())
      .ilike('folio', escapeLike(folioNorm))
      .maybeSingle();
    data = fallback.data;
    error = fallback.error;
  }

  if (error) throw error;
  return (data as PedidoRastreoRow | null) ?? null;
}

async function obtenerDetalleRastreo(orgId: string, folioRaw: string) {
  const folioNorm = folioRaw.trim();
  if (!folioNorm) {
    throw new HttpStatusError(400, 'Folio inválido');
  }

  const pedido = await buscarPedidoRastreo(orgId, folioNorm);
  if (!pedido) {
    throw new HttpStatusError(404, 'Pedido no encontrado');
  }

  let clienteData = {
    nombre: 'Cliente',
    apto_promociones: false,
    monedero: 0,
    contador_servicios: 0,
  };

  if (pedido.clientes) {
    const raw = Array.isArray(pedido.clientes) ? pedido.clientes[0] : pedido.clientes;
    if (raw) {
      clienteData = {
        nombre: raw.nombre || 'Cliente',
        apto_promociones: raw.apto_promociones ?? false,
        monedero: Number(raw.monedero) || 0,
        contador_servicios: Number(raw.contador_servicios) || 0,
      };
    }
  }

  const [evidenciasRes, extrasCliente] = await Promise.all([
    supabaseAdmin
      .from('pedido_evidencias')
      .select('url, tipo, nota')
      .eq('pedido_id', pedido.id),
    ServiciosExtrasService.listarExtras(pedido.org_id, {
      activo: true,
      disponible_cliente: true,
    }),
  ]);

  const evidencias = evidenciasRes.data;
  const extrasAplicados = normalizarExtrasAplicados(pedido.extras_aplicados);
  const kilosCol = Number(pedido.kilos_base);
  const kilosBase =
    Number.isFinite(kilosCol) && kilosCol > 0
      ? round2(kilosCol)
      : extraerKilosDeDescripcion(pedido.descripcion);

  const extrasAplicadosMap = new Map(extrasAplicados.map((e) => [e.id, e]));
  const extrasDisponibles = extrasCliente.map((extra) => {
    const aplicado = extrasAplicadosMap.get(extra.id);
    const calc = calcularMontoExtra(extra, kilosBase);
    return {
      id: extra.id,
      nombre: extra.nombre,
      descripcion: extra.descripcion,
      tipo_cobro: extra.tipo_cobro,
      precio: extra.precio,
      icono: extra.icono,
      aplicado: Boolean(aplicado),
      aplicable: Boolean(aplicado) || calc.aplicable,
      monto_calculado: aplicado ? aplicado.monto : calc.monto,
      cantidad_kg: aplicado ? (aplicado.cantidad_kg ?? null) : calc.cantidad_kg,
      origen: aplicado?.origen ?? null,
    };
  });

  const primerNombre = clienteData.nombre.split(' ')[0];
  const tieneDescuentoActivo = Boolean(pedido.promo_canjeada && Number(pedido.descuento_aplicado) > 0);

  return {
    org_id: pedido.org_id,
    folio: pedido.folio,
    cliente: primerNombre,
    descripcion: pedido.descripcion,
    estado: pedido.estado,
    total: Number(pedido.monto_total) || 0,
    pendiente: Number(pedido.saldo_pendiente) || 0,
    fecha_entrega: pedido.fecha_entrega_estimada,
    descuento_aplicado: pedido.descuento_aplicado,
    promo_canjeada: tieneDescuentoActivo,
    fotos: evidencias || [],
    puede_editar_extras: pedido.estado === 'recibido',
    kilos_base: kilosBase,
    extras_aplicados: extrasAplicados,
    extras_disponibles: extrasDisponibles,
    lealtad: LealtadService.construirInfoLealtadPublica(clienteData, {
      estado: pedido.estado,
      promo_canjeada: pedido.promo_canjeada ?? false,
      descuento_aplicado: pedido.descuento_aplicado ?? 0,
      monto_total: pedido.monto_total,
      saldo_pendiente: pedido.saldo_pendiente,
    }),
  };
}

async function toggleExtraEnRastreo(
  orgId: string,
  folioRaw: string,
  body: unknown
) {
  const folioNorm = folioRaw.trim();
  if (!folioNorm) {
    throw new HttpStatusError(400, 'Folio inválido');
  }

  if (!body || typeof body !== 'object') {
    throw new HttpStatusError(400, 'Solicitud inválida.');
  }
  const { extra_id, habilitado } = body as { extra_id?: unknown; habilitado?: unknown };
  if (typeof extra_id !== 'string' || !UUID_RE.test(extra_id.trim())) {
    throw new HttpStatusError(400, 'El identificador del servicio extra es inválido.');
  }
  if (typeof habilitado !== 'boolean') {
    throw new HttpStatusError(400, 'Debes indicar si deseas habilitar o deshabilitar el servicio extra.');
  }

  const extraId = extra_id.trim();
  const pedido = await buscarPedidoRastreo(orgId, folioNorm);
  if (!pedido) {
    throw new HttpStatusError(404, 'Pedido no encontrado');
  }

  if (pedido.estado !== 'recibido') {
    throw new HttpStatusError(
      409,
      'Los servicios extra solo pueden modificarse mientras tu pedido está en recepción (antes de iniciar lavado).'
    );
  }

  const extrasActuales = normalizarExtrasAplicados(pedido.extras_aplicados);
  const kilosCol = Number(pedido.kilos_base);
  const kilosBase =
    Number.isFinite(kilosCol) && kilosCol > 0
      ? round2(kilosCol)
      : extraerKilosDeDescripcion(pedido.descripcion);

  const extrasCatalogo = await ServiciosExtrasService.listarExtras(pedido.org_id);
  const extraCatalogo = extrasCatalogo.find((e) => e.id === extraId);

  let extrasNuevos: PedidoExtraAplicado[] = extrasActuales;
  let deltaMonto = 0;
  let mensaje = '';

  if (habilitado) {
    if (!extraCatalogo || !extraCatalogo.activo || !extraCatalogo.disponible_cliente) {
      throw new HttpStatusError(404, 'Este servicio extra no está disponible para clientes.');
    }

    const yaAplicado = extrasActuales.find((e) => e.id === extraId);
    if (yaAplicado) {
      return {
        ok: true,
        mensaje: `"${extraCatalogo.nombre}" ya está agregado a tu pedido.`,
        detalle: await obtenerDetalleRastreo(orgId, folioNorm),
      };
    }

    const calc = calcularMontoExtra(extraCatalogo, kilosBase);
    if (!calc.aplicable) {
      throw new HttpStatusError(
        400,
        'Este servicio se cobra por kilogramo y requiere que tu pedido tenga kilos registrados.'
      );
    }

    const nuevoExtra: PedidoExtraAplicado = {
      id: extraCatalogo.id,
      nombre: extraCatalogo.nombre,
      tipo_cobro: extraCatalogo.tipo_cobro,
      precio_unitario: extraCatalogo.precio,
      cantidad_kg: calc.cantidad_kg,
      monto: calc.monto,
      origen: 'cliente',
      agregado_at: new Date().toISOString(),
    };
    extrasNuevos = [...extrasActuales, nuevoExtra];
    deltaMonto = calc.monto;
    mensaje = `Se agregó "${extraCatalogo.nombre}" (+$${calc.monto.toFixed(2)} MXN) a tu pedido.`;
  } else {
    const existente = extrasActuales.find((e) => e.id === extraId);
    if (!existente) {
      return {
        ok: true,
        mensaje: 'El servicio extra no estaba activo en tu pedido.',
        detalle: await obtenerDetalleRastreo(orgId, folioNorm),
      };
    }

    const permitidoDesactivar =
      existente.origen === 'cliente' || Boolean(extraCatalogo?.disponible_cliente);
    if (!permitidoDesactivar) {
      throw new HttpStatusError(
        403,
        'Este servicio extra fue asignado en sucursal y no puede retirarse desde el enlace.'
      );
    }

    extrasNuevos = extrasActuales.filter((e) => e.id !== extraId);
    deltaMonto = -existente.monto;
    mensaje = `Se retiró "${existente.nombre}" de tu pedido.`;
  }

  const oldTotal = Number(pedido.monto_total) || 0;
  const oldSaldo = Number(pedido.saldo_pendiente) || 0;
  const descOriginal = Number(pedido.descuento_aplicado) || 0;
  const yaPagado = oldTotal > 0 ? Math.max(0, round2(oldTotal - descOriginal - oldSaldo)) : 0;

  const nuevoTotal = Math.max(0, round2(oldTotal + deltaMonto));
  const nuevoSaldo = Math.max(0, round2(nuevoTotal - descOriginal - yaPagado));
  const nuevaDescripcion = reconciliarDescripcionConExtras(
    pedido.descripcion,
    extrasActuales,
    extrasNuevos
  );

  const { error: updateError } = await supabaseAdmin
    .from('pedidos')
    .update({
      monto_total: nuevoTotal,
      saldo_pendiente: nuevoSaldo,
      descripcion: nuevaDescripcion,
      extras_aplicados: extrasNuevos,
      ...(kilosBase > 0 ? { kilos_base: kilosBase } : {}),
    })
    .eq('id', pedido.id)
    .eq('org_id', pedido.org_id);

  if (updateError) {
    if (esErrorTablaOColumnaFaltante(updateError)) {
      throw new HttpStatusError(
        503,
        'Esta función requiere aplicar la migración 005 en la base de datos.'
      );
    }
    throw updateError;
  }

  return {
    ok: true,
    mensaje,
    detalle: await obtenerDetalleRastreo(orgId, folioNorm),
  };
}

function responderErrorRastreo(etiqueta: string, err: unknown, res: import('express').Response) {
  if (err && typeof err === 'object' && 'status' in err && typeof err.status === 'number') {
    const msg = 'message' in err && typeof err.message === 'string' ? err.message : 'Error en solicitud';
    return res.status(err.status).json({ error: msg });
  }
  console.error(etiqueta, err);
  return res.status(500).json({ error: 'Error interno del servidor' });
}

r.get(`/:orgId(${ORG_ID_PATTERN})/:folio`, async (req, res) => {
  try {
    const { orgId, folio } = req.params;
    const respuesta = await obtenerDetalleRastreo(orgId, folio);
    res.json(respuesta);
  } catch (e: unknown) {
    responderErrorRastreo('[rastreo] GET /rastreo/:orgId/:folio', e, res);
  }
});

r.post(`/:orgId(${ORG_ID_PATTERN})/:folio/canjear`, async (req, res) => {
  try {
    const { orgId, folio } = req.params;
    const result = await LealtadService.canjearMonederoEnPedido(orgId.toLowerCase(), folio);
    res.json(result);
  } catch (e: unknown) {
    responderErrorRastreo('[rastreo] POST /rastreo/:orgId/:folio/canjear', e, res);
  }
});

r.post(`/:orgId(${ORG_ID_PATTERN})/:folio/extras`, async (req, res) => {
  try {
    const { orgId, folio } = req.params;
    const result = await toggleExtraEnRastreo(orgId.toLowerCase(), folio, req.body);
    res.json(result);
  } catch (e: unknown) {
    responderErrorRastreo('[rastreo] POST /rastreo/:orgId/:folio/extras', e, res);
  }
});

// Compatibilidad con enlaces previos de 1 segmento cuando el folio no presenta colision entre organizaciones
r.get('/:folio', async (req, res) => {
  try {
    const { folio } = req.params;
    const orgId = await resolverOrgPorFolioUnico(folio);
    const respuesta = await obtenerDetalleRastreo(orgId, folio);
    res.json(respuesta);
  } catch (e: unknown) {
    responderErrorRastreo('[rastreo] GET /rastreo/:folio', e, res);
  }
});

r.post('/:folio/canjear', async (req, res) => {
  try {
    const { folio } = req.params;
    const orgId = await resolverOrgPorFolioUnico(folio);
    const result = await LealtadService.canjearMonederoEnPedido(orgId, folio);
    res.json(result);
  } catch (e: unknown) {
    responderErrorRastreo('[rastreo] POST /rastreo/:folio/canjear', e, res);
  }
});

r.post('/:folio/extras', async (req, res) => {
  try {
    const { folio } = req.params;
    const orgId = await resolverOrgPorFolioUnico(folio);
    const result = await toggleExtraEnRastreo(orgId, folio, req.body);
    res.json(result);
  } catch (e: unknown) {
    responderErrorRastreo('[rastreo] POST /rastreo/:folio/extras', e, res);
  }
});

export default r;

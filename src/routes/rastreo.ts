import { Router } from 'express';
import { supabaseAdmin } from '../lib/supabase';
import { escapeLike } from '../lib/validate';
import { LealtadService } from '../services/lealtad.service';
import {
  PedidoExtraAplicado,
  ServiciosExtrasService,
  calcularMontoExtra,
  esErrorTablaOColumnaFaltante,
  extraEditableEnEstado,
  extraerKilosDeDescripcion,
  normalizarExtrasAplicados,
  reconciliarDescripcionConExtras,
} from '../services/servicios-extras.service';

const r = Router();

const ORG_ID_PATTERN = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DIRECCION_LEN = 240;

const SELECT_PEDIDO_RASTREO_BASE = `
  id, org_id, folio, estado, descripcion, monto_total, saldo_pendiente,
  fecha_entrega_estimada, descuento_aplicado, promo_canjeada,
  clientes(id, nombre, apto_promociones, monedero, contador_servicios)
`;
const SELECT_PEDIDO_RASTREO_GEO = `
  id, org_id, folio, estado, descripcion, monto_total, saldo_pendiente,
  fecha_entrega_estimada, descuento_aplicado, promo_canjeada,
  kilos_base, extras_aplicados, direccion_entrega, entrega_lat, entrega_lng,
  clientes(id, nombre, direccion, latitud, longitud, apto_promociones, monedero, contador_servicios)
`;
const SELECT_PEDIDO_RASTREO_EXT = `
  id, org_id, folio, estado, descripcion, monto_total, saldo_pendiente,
  fecha_entrega_estimada, descuento_aplicado, promo_canjeada,
  kilos_base, extras_aplicados, direccion_entrega,
  clientes(id, nombre, direccion, apto_promociones, monedero, contador_servicios)
`;
const SELECT_PEDIDO_RASTREO_V1 = `
  id, org_id, folio, estado, descripcion, monto_total, saldo_pendiente,
  fecha_entrega_estimada, descuento_aplicado, promo_canjeada,
  kilos_base, extras_aplicados,
  clientes(id, nombre, direccion, apto_promociones, monedero, contador_servicios)
`;

interface ClienteRastreoRow {
  id: string;
  nombre: string | null;
  direccion?: string | null;
  latitud?: number | string | null;
  longitud?: number | string | null;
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
  direccion_entrega?: string | null;
  entrega_lat?: number | string | null;
  entrega_lng?: number | string | null;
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

function extraerClienteRow(raw: ClienteRastreoRow | ClienteRastreoRow[] | null | undefined): ClienteRastreoRow | null {
  if (!raw) return null;
  return Array.isArray(raw) ? (raw[0] ?? null) : raw;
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

function normalizarCoord(valor: unknown): number | null {
  if (valor === null || valor === undefined || valor === '') return null;
  const num = Number(valor);
  if (!Number.isFinite(num)) return null;
  const r = Math.round(num * 1e6) / 1e6;
  return r === 0 ? 0 : r;
}

function parsearCoordsBody(latRaw: unknown, lngRaw: unknown): {
  provistas: boolean;
  lat: number | null;
  lng: number | null;
} {
  const hasLat = latRaw !== undefined;
  const hasLng = lngRaw !== undefined;
  if (!hasLat && !hasLng) return { provistas: false, lat: null, lng: null };
  if (latRaw === null && lngRaw === null) return { provistas: true, lat: null, lng: null };
  if (latRaw === null || lngRaw === null || !hasLat || !hasLng) {
    throw new HttpStatusError(400, 'Debes enviar tanto latitud como longitud válidas.');
  }
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  if (
    typeof latRaw === 'boolean' ||
    typeof lngRaw === 'boolean' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    throw new HttpStatusError(400, 'Las coordenadas GPS están fuera de rango.');
  }
  return { provistas: true, lat: normalizarCoord(lat), lng: normalizarCoord(lng) };
}

async function buscarPedidoRastreo(orgId: string, folioNorm: string): Promise<PedidoRastreoRow | null> {
  const first = await supabaseAdmin
    .from('pedidos')
    .select(SELECT_PEDIDO_RASTREO_GEO)
    .eq('org_id', orgId.toLowerCase())
    .ilike('folio', escapeLike(folioNorm))
    .maybeSingle();

  let data: unknown = first.data;
  let error = first.error;

  if (error && esErrorTablaOColumnaFaltante(error)) {
    const ext = await supabaseAdmin
      .from('pedidos')
      .select(SELECT_PEDIDO_RASTREO_EXT)
      .eq('org_id', orgId.toLowerCase())
      .ilike('folio', escapeLike(folioNorm))
      .maybeSingle();
    data = ext.data;
    error = ext.error;

    if (error && esErrorTablaOColumnaFaltante(error)) {
      const v1 = await supabaseAdmin
        .from('pedidos')
        .select(SELECT_PEDIDO_RASTREO_V1)
        .eq('org_id', orgId.toLowerCase())
        .ilike('folio', escapeLike(folioNorm))
        .maybeSingle();
      data = v1.data;
      error = v1.error;

      if (error && esErrorTablaOColumnaFaltante(error)) {
        const base = await supabaseAdmin
          .from('pedidos')
          .select(SELECT_PEDIDO_RASTREO_BASE)
          .eq('org_id', orgId.toLowerCase())
          .ilike('folio', escapeLike(folioNorm))
          .maybeSingle();
        data = base.data;
        error = base.error;
      }
    }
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

  const clienteRaw = extraerClienteRow(pedido.clientes);
  const clienteData = {
    nombre: clienteRaw?.nombre || 'Cliente',
    direccion: typeof clienteRaw?.direccion === 'string' && clienteRaw.direccion.trim()
      ? clienteRaw.direccion.trim()
      : null,
    apto_promociones: clienteRaw?.apto_promociones ?? false,
    monedero: Number(clienteRaw?.monedero) || 0,
    contador_servicios: Number(clienteRaw?.contador_servicios) || 0,
  };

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
    const puedeEditar = extraEditableEnEstado(extra.etapa_limite_cliente, pedido.estado);
    return {
      id: extra.id,
      nombre: extra.nombre,
      descripcion: extra.descripcion,
      tipo_cobro: extra.tipo_cobro,
      precio: extra.precio,
      icono: extra.icono,
      etapa_limite_cliente: extra.etapa_limite_cliente,
      requiere_direccion: extra.requiere_direccion,
      puede_editar: puedeEditar,
      aplicado: Boolean(aplicado),
      aplicable: Boolean(aplicado) || calc.aplicable,
      monto_calculado: aplicado ? aplicado.monto : calc.monto,
      cantidad_kg: aplicado ? (aplicado.cantidad_kg ?? null) : calc.cantidad_kg,
      origen: aplicado?.origen ?? null,
    };
  });

  const direccionPedido =
    typeof pedido.direccion_entrega === 'string' && pedido.direccion_entrega.trim()
      ? pedido.direccion_entrega.trim()
      : null;

  const primerNombre = clienteData.nombre.split(' ')[0];
  const tieneDescuentoActivo = Boolean(pedido.promo_canjeada && Number(pedido.descuento_aplicado) > 0);
  const puedeEditarAlguno =
    pedido.estado === 'recibido' || extrasDisponibles.some((e) => e.puede_editar);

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
    puede_editar_extras: puedeEditarAlguno,
    kilos_base: kilosBase,
    direccion_entrega: direccionPedido,
    direccion_cliente: clienteData.direccion,
    entrega_lat: normalizarCoord(pedido.entrega_lat),
    entrega_lng: normalizarCoord(pedido.entrega_lng),
    cliente_lat: normalizarCoord(clienteRaw?.latitud),
    cliente_lng: normalizarCoord(clienteRaw?.longitud),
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
  const { extra_id, habilitado, direccion_entrega, entrega_lat, entrega_lng } = body as {
    extra_id?: unknown;
    habilitado?: unknown;
    direccion_entrega?: unknown;
    entrega_lat?: unknown;
    entrega_lng?: unknown;
  };
  if (typeof extra_id !== 'string' || !UUID_RE.test(extra_id.trim())) {
    throw new HttpStatusError(400, 'El identificador del servicio extra es inválido.');
  }
  if (typeof habilitado !== 'boolean') {
    throw new HttpStatusError(400, 'Debes indicar si deseas habilitar o deshabilitar el servicio extra.');
  }

  const coordsBody = parsearCoordsBody(entrega_lat, entrega_lng);

  let direccionBody: string | null = null;
  if (direccion_entrega !== undefined && direccion_entrega !== null) {
    if (typeof direccion_entrega !== 'string') {
      throw new HttpStatusError(400, 'La dirección de entrega es inválida.');
    }
    const limpia = direccion_entrega.trim();
    if (limpia.length > MAX_DIRECCION_LEN) {
      throw new HttpStatusError(400, 'La dirección no puede exceder 240 caracteres.');
    }
    direccionBody = limpia || null;
  }

  const extraId = extra_id.trim();
  const pedido = await buscarPedidoRastreo(orgId, folioNorm);
  if (!pedido) {
    throw new HttpStatusError(404, 'Pedido no encontrado');
  }

  const clienteRaw = extraerClienteRow(pedido.clientes);
  const clienteDireccion =
    typeof clienteRaw?.direccion === 'string' && clienteRaw.direccion.trim()
      ? clienteRaw.direccion.trim()
      : null;
  const clienteLat = normalizarCoord(clienteRaw?.latitud);
  const clienteLng = normalizarCoord(clienteRaw?.longitud);
  const pedidoLat = normalizarCoord(pedido.entrega_lat);
  const pedidoLng = normalizarCoord(pedido.entrega_lng);

  const extrasActuales = normalizarExtrasAplicados(pedido.extras_aplicados);
  const kilosCol = Number(pedido.kilos_base);
  const kilosBase =
    Number.isFinite(kilosCol) && kilosCol > 0
      ? round2(kilosCol)
      : extraerKilosDeDescripcion(pedido.descripcion);

  const extrasCatalogo = await ServiciosExtrasService.listarExtras(pedido.org_id);
  const extraCatalogo = extrasCatalogo.find((e) => e.id === extraId);

  const etapaLimite = extraCatalogo?.etapa_limite_cliente ?? 'recibido';
  if (!extraEditableEnEstado(etapaLimite, pedido.estado)) {
    throw new HttpStatusError(
      409,
      etapaLimite === 'listo'
        ? 'Este servicio ya no puede modificarse porque tu pedido fue entregado o cancelado.'
        : 'Este servicio extra solo puede modificarse mientras tu pedido está en recepción (antes de iniciar lavado).'
    );
  }

  let extrasNuevos: PedidoExtraAplicado[] = extrasActuales;
  let deltaMonto = 0;
  let mensaje = '';
  let direccionFinal: string | null | undefined = undefined;
  let latFinal: number | null | undefined = undefined;
  let lngFinal: number | null | undefined = undefined;

  if (habilitado) {
    if (!extraCatalogo || !extraCatalogo.activo || !extraCatalogo.disponible_cliente) {
      throw new HttpStatusError(404, 'Este servicio extra no está disponible para clientes.');
    }

    const latResuelta = coordsBody.provistas ? coordsBody.lat : (pedidoLat ?? clienteLat);
    const lngResuelta = coordsBody.provistas ? coordsBody.lng : (pedidoLng ?? clienteLng);
    const tieneCoordsResueltas = latResuelta !== null && lngResuelta !== null;

    let direccionResuelta =
      direccionBody ??
      (typeof pedido.direccion_entrega === 'string' && pedido.direccion_entrega.trim()
        ? pedido.direccion_entrega.trim()
        : null) ??
      clienteDireccion;

    if (extraCatalogo.requiere_direccion && !direccionResuelta && tieneCoordsResueltas) {
      direccionResuelta = 'Ubicación GPS compartida';
    }

    if (extraCatalogo.requiere_direccion && !direccionResuelta && !tieneCoordsResueltas) {
      throw new HttpStatusError(
        400,
        'Por favor ingresa la dirección y referencias o comparte tu ubicación GPS para el servicio a domicilio.'
      );
    }

    const yaAplicado = extrasActuales.find((e) => e.id === extraId);
    if (yaAplicado) {
      const dirCambio =
        extraCatalogo.requiere_direccion &&
        Boolean(direccionBody) &&
        direccionBody !== (pedido.direccion_entrega ?? '').trim();
      const coordsCambiaron =
        extraCatalogo.requiere_direccion &&
        coordsBody.provistas &&
        (coordsBody.lat !== pedidoLat || coordsBody.lng !== pedidoLng);

      if (dirCambio || coordsCambiaron) {
        const patchPedido: Record<string, unknown> = {};
        if (dirCambio) patchPedido.direccion_entrega = direccionBody;
        if (coordsCambiaron) {
          patchPedido.entrega_lat = coordsBody.lat;
          patchPedido.entrega_lng = coordsBody.lng;
        }
        let { error: dirErr } = await supabaseAdmin
          .from('pedidos')
          .update(patchPedido)
          .eq('id', pedido.id)
          .eq('org_id', pedido.org_id);
        if (dirErr && esErrorTablaOColumnaFaltante(dirErr)) {
          const { entrega_lat: _gl, entrega_lng: _gg, ...sinGeo } = patchPedido;
          if (Object.keys(sinGeo).length > 0) {
            const retryDir = await supabaseAdmin
              .from('pedidos')
              .update(sinGeo)
              .eq('id', pedido.id)
              .eq('org_id', pedido.org_id);
            dirErr = retryDir.error;
          } else {
            dirErr = null;
          }
        }
        if (dirErr && !esErrorTablaOColumnaFaltante(dirErr)) throw dirErr;

        if (clienteRaw?.id) {
          const cliPatch: Record<string, unknown> = {};
          if (dirCambio && !clienteDireccion && direccionBody) cliPatch.direccion = direccionBody;
          if (coordsCambiaron && coordsBody.lat !== null && coordsBody.lng !== null && (clienteLat === null || clienteLng === null)) {
            cliPatch.latitud = coordsBody.lat;
            cliPatch.longitud = coordsBody.lng;
            cliPatch.ubicacion_actualizada_at = new Date().toISOString();
          }
          if (Object.keys(cliPatch).length > 0) {
            const { error: cliErr } = await supabaseAdmin
              .from('clientes')
              .update(cliPatch)
              .eq('id', clienteRaw.id)
              .eq('org_id', pedido.org_id);
            if (cliErr && esErrorTablaOColumnaFaltante(cliErr) && 'direccion' in cliPatch) {
              await supabaseAdmin
                .from('clientes')
                .update({ direccion: cliPatch.direccion })
                .eq('id', clienteRaw.id)
                .eq('org_id', pedido.org_id);
            }
          }
        }
        return {
          ok: true,
          mensaje: coordsCambiaron && !dirCambio
            ? 'Ubicación GPS de entrega actualizada.'
            : 'Dirección de entrega actualizada.',
          detalle: await obtenerDetalleRastreo(orgId, folioNorm),
        };
      }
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
      requiere_direccion: extraCatalogo.requiere_direccion,
      origen: 'cliente',
      agregado_at: new Date().toISOString(),
    };
    extrasNuevos = [...extrasActuales, nuevoExtra];
    deltaMonto = calc.monto;
    if (extraCatalogo.requiere_direccion) {
      if (direccionResuelta) {
        direccionFinal = direccionResuelta;
      }
      if (tieneCoordsResueltas) {
        latFinal = latResuelta;
        lngFinal = lngResuelta;
      }
    }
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

    const sigueConDireccion = extrasNuevos.some((ex) => {
      if (ex.requiere_direccion) return true;
      const cat = extrasCatalogo.find((c) => c.id === ex.id);
      return Boolean(cat?.requiere_direccion);
    });
    if (!sigueConDireccion && (existente.requiere_direccion || extraCatalogo?.requiere_direccion)) {
      direccionFinal = null;
      latFinal = null;
      lngFinal = null;
    }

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

  const updatePayload: Record<string, unknown> = {
    monto_total: nuevoTotal,
    saldo_pendiente: nuevoSaldo,
    descripcion: nuevaDescripcion,
    extras_aplicados: extrasNuevos,
    ...(kilosBase > 0 ? { kilos_base: kilosBase } : {}),
    ...(direccionFinal !== undefined ? { direccion_entrega: direccionFinal } : {}),
    ...(latFinal !== undefined ? { entrega_lat: latFinal } : {}),
    ...(lngFinal !== undefined ? { entrega_lng: lngFinal } : {}),
  };

  let { error: updateError } = await supabaseAdmin
    .from('pedidos')
    .update(updatePayload)
    .eq('id', pedido.id)
    .eq('org_id', pedido.org_id);

  if (updateError && esErrorTablaOColumnaFaltante(updateError)) {
    const { entrega_lat: _gl, entrega_lng: _gg, ...sinGeo } = updatePayload;
    const retryGeo = await supabaseAdmin
      .from('pedidos')
      .update(sinGeo)
      .eq('id', pedido.id)
      .eq('org_id', pedido.org_id);
    updateError = retryGeo.error;

    if (updateError && esErrorTablaOColumnaFaltante(updateError) && 'direccion_entrega' in sinGeo) {
      const { direccion_entrega: _d, ...sinDir } = sinGeo;
      const retry = await supabaseAdmin
        .from('pedidos')
        .update(sinDir)
        .eq('id', pedido.id)
        .eq('org_id', pedido.org_id);
      updateError = retry.error;
    }
  }

  if (updateError) {
    if (esErrorTablaOColumnaFaltante(updateError)) {
      throw new HttpStatusError(
        503,
        'Esta función requiere aplicar las migraciones 005 y 006 en la base de datos.'
      );
    }
    throw updateError;
  }

  if (clienteRaw?.id) {
    const cliPatch: Record<string, unknown> = {};
    if (direccionFinal && direccionFinal !== 'Ubicación GPS compartida' && !clienteDireccion) {
      cliPatch.direccion = direccionFinal;
    }
    if (
      typeof latFinal === 'number' &&
      typeof lngFinal === 'number' &&
      (clienteLat === null || clienteLng === null)
    ) {
      cliPatch.latitud = latFinal;
      cliPatch.longitud = lngFinal;
      cliPatch.ubicacion_actualizada_at = new Date().toISOString();
    }
    if (Object.keys(cliPatch).length > 0) {
      const { error: cliErr } = await supabaseAdmin
        .from('clientes')
        .update(cliPatch)
        .eq('id', clienteRaw.id)
        .eq('org_id', pedido.org_id);
      if (cliErr && esErrorTablaOColumnaFaltante(cliErr) && 'direccion' in cliPatch) {
        await supabaseAdmin
          .from('clientes')
          .update({ direccion: cliPatch.direccion })
          .eq('id', clienteRaw.id)
          .eq('org_id', pedido.org_id);
      }
    }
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

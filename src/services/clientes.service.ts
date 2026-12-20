import { supabaseAdmin } from '../lib/supabase';
import { escapeLike } from '../lib/validate';
import { LealtadService, esErrorColumnaOpcionalLealtad } from './lealtad.service';
import { esErrorTablaOColumnaFaltante } from './servicios-extras.service';

const ESTADOS_ACTIVOS_PEDIDO = new Set(['recibido', 'lavando', 'secando', 'doblando', 'listo']);

function redondearCoord(valor: number): number {
  const n = Math.round(valor * 1e6) / 1e6;
  return n === 0 ? 0 : n;
}

function normalizarUbicacionCliente(input: Record<string, any>): {
  latitud?: number | null;
  longitud?: number | null;
  ubicacion_actualizada_at?: string | null;
} {
  const hasLat = 'latitud' in input && input.latitud !== undefined;
  const hasLng = 'longitud' in input && input.longitud !== undefined;
  if (!hasLat && !hasLng) return {};

  if (input.latitud === null || input.longitud === null) {
    return {
      latitud: null,
      longitud: null,
      ubicacion_actualizada_at: null,
    };
  }

  const lat = Number(input.latitud);
  const lng = Number(input.longitud);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    const err: any = new Error('Las coordenadas de ubicación son inválidas.');
    err.status = 400;
    throw err;
  }

  const fechaRaw = typeof input.ubicacion_actualizada_at === 'string' && input.ubicacion_actualizada_at.trim()
    ? input.ubicacion_actualizada_at.trim()
    : new Date().toISOString();

  return {
    latitud: redondearCoord(lat),
    longitud: redondearCoord(lng),
    ubicacion_actualizada_at: fechaRaw,
  };
}

function redondearDosDecimales(valor: number): number {
  const n = Math.round(valor * 100) / 100;
  return n === 0 ? 0 : n;
}

function extraerNombreRelacion(rel: { nombre?: string | null } | Array<{ nombre?: string | null }> | null | undefined, fallback: string): string {
  if (Array.isArray(rel)) return rel[0]?.nombre || fallback;
  return rel?.nombre || fallback;
}

export class ClientesService {
  static normalizarYValidarTelefono(tel: string): string {
    if (!tel) {
      throw new Error('El número de teléfono es obligatorio');
    }
    let clean = tel.replace(/\D/g, '');
    if (clean.startsWith('52') && clean.length === 12) {
      clean = clean.substring(2);
    }
    if (clean.length === 11 && clean.startsWith('1')) {
      clean = clean.substring(1);
    }
    if (clean.length !== 10) {
      throw new Error('El número de teléfono debe tener 10 dígitos (puedes incluir prefijo +52, espacios o guiones)');
    }
    return clean;
  }

  static async listarClientes(org_id: string, params: { q?: any; limit?: any; offset?: any; filter?: any }) {
    const { q, limit, offset, filter } = params;

    let query = supabaseAdmin
      .from('clientes')
      .select('*', { count: 'exact' })
      .eq('org_id', org_id)
      .order('nombre', { ascending: true });

    if (filter === 'falta_promo') {
      const startOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();
      query = query.or(`fecha_ultima_promo.is.null,fecha_ultima_promo.lt.${startOfMonth}`);
    } else if (filter === '0-15') {
      const fifteenDaysAgo = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000).toISOString();
      query = query.gte('ultima_visita', fifteenDaysAgo);
    } else if (filter === '16-45') {
      const fifteenDaysAgo = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000).toISOString();
      const fortyFiveDaysAgo = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString();
      query = query.lt('ultima_visita', fifteenDaysAgo).gte('ultima_visita', fortyFiveDaysAgo);
    } else if (filter === '45plus') {
      const fortyFiveDaysAgo = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString();
      query = query.or(`ultima_visita.is.null,ultima_visita.lt.${fortyFiveDaysAgo}`);
    }

    if (q && String(q).trim()) {
      const term = escapeLike(String(q).trim());
      query = query.or(`nombre.ilike.%${term}%,telefono.ilike.%${term}%`);
    }

    const rawLim = limit !== undefined ? Number(limit) : undefined;
    const rawOff = offset !== undefined ? Number(offset) : undefined;
    const lim = rawLim !== undefined && Number.isFinite(rawLim) ? Math.min(Math.max(0, Math.floor(rawLim)), 100) : undefined;
    const off = rawOff !== undefined && Number.isFinite(rawOff) ? Math.max(0, Math.floor(rawOff)) : undefined;
    if (lim !== undefined && lim > 0 && off !== undefined) {
      query = query.range(off, off + lim - 1);
    } else if (lim !== undefined && lim > 0) {
      query = query.limit(lim);
    }

    const { data, error, count } = await query;
    if (error) throw error;

    return { data: data || [], count: count || 0 };
  }

  static async obtenerEstadisticas(org_id: string) {
    const { data, error } = await supabaseAdmin
      .from('clientes')
      .select('id, ultima_visita, fecha_ultima_promo, permite_whatsapp, frecuencia_recordatorio')
      .eq('org_id', org_id);

    if (error) throw error;

    let faltan_promo = 0;
    let active_0_15 = 0;
    let risk_16_45 = 0;
    let lost_45plus = 0;
    let con_whatsapp = 0;

    const frecuencias: Record<string, number> = { '7': 0, '15': 0, '30': 0, otros: 0 };
    const now = Date.now();
    const startOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);

    data?.forEach((c) => {
      if (c.permite_whatsapp) con_whatsapp++;

      const f = String(c.frecuencia_recordatorio || 15);
      if (['7', '15', '30'].includes(f)) frecuencias[f]++;
      else frecuencias.otros++;

      if (!c.fecha_ultima_promo || new Date(c.fecha_ultima_promo) < startOfMonth) {
        faltan_promo++;
      }

      if (!c.ultima_visita) {
        lost_45plus++;
      } else {
        const diff = now - new Date(c.ultima_visita).getTime();
        const dias = diff / (1000 * 3600 * 24);
        if (dias <= 15) active_0_15++;
        else if (dias <= 45) risk_16_45++;
        else lost_45plus++;
      }
    });

    return {
      total: data?.length || 0,
      faltan_promo,
      con_whatsapp,
      frecuencias,
      segmentos: { active_0_15, risk_16_45, lost_45plus },
    };
  }

  static async obtenerCliente(id: string, org_id: string) {
    const { data, error } = await supabaseAdmin
      .from('clientes')
      .select('*')
      .eq('id', id)
      .eq('org_id', org_id)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        const err: any = new Error('Cliente no encontrado');
        err.status = 404;
        throw err;
      }
      throw error;
    }
    return data;
  }

  static async obtenerHistorialCliente(id: string, org_id: string) {
    const cliente = await this.obtenerCliente(id, org_id);

    const selectConLealtad =
      'id, folio, descripcion, estado, monto_total, saldo_pendiente, descuento_aplicado, promo_canjeada, puntos_generados, monedero_ganado, fecha_promo_canjeada, fecha_entrega_estimada, fecha_entregado, created_at, updated_at, sucursal_id, sucursales(nombre)';
    const selectSinLealtad =
      'id, folio, descripcion, estado, monto_total, saldo_pendiente, descuento_aplicado, promo_canjeada, puntos_generados, fecha_entrega_estimada, fecha_entregado, created_at, updated_at, sucursal_id, sucursales(nombre)';

    const fetchPedidosCliente = async (selectCols: string) => {
      const out: any[] = [];
      let from = 0;
      const batchSize = 1000;
      while (true) {
        const { data, error } = await supabaseAdmin
          .from('pedidos')
          .select(selectCols)
          .eq('org_id', org_id)
          .eq('cliente_id', id)
          .order('created_at', { ascending: false })
          .range(from, from + batchSize - 1);
        if (error) throw error;
        if (!data || data.length === 0) break;
        out.push(...data);
        if (data.length < batchSize) break;
        from += batchSize;
      }
      return out;
    };

    let pedidosList: any[];
    try {
      pedidosList = await fetchPedidosCliente(selectConLealtad);
    } catch (err: any) {
      if (esErrorColumnaOpcionalLealtad(err)) {
        pedidosList = await fetchPedidosCliente(selectSinLealtad);
      } else {
        throw err;
      }
    }

    const pedidoIds = pedidosList.map((p) => p.id).filter(Boolean);
    const evidenciasPorPedido = new Map<string, any[]>();
    const movimientosPorPedido = new Map<string, any[]>();

    const CHUNK_SIZE = 200;
    for (let i = 0; i < pedidoIds.length; i += CHUNK_SIZE) {
      const chunk = pedidoIds.slice(i, i + CHUNK_SIZE);

      const [evRes, movRes] = await Promise.all([
        supabaseAdmin
          .from('pedido_evidencias')
          .select('id, pedido_id, url, tipo, nota, created_at')
          .in('pedido_id', chunk)
          .order('created_at', { ascending: true }),
        supabaseAdmin
          .from('movimientos')
          .select('id, pedido_id, tipo, monto, fecha, metodo_pago, nota, created_at, categorias(nombre)')
          .eq('org_id', org_id)
          .in('pedido_id', chunk)
          .order('fecha', { ascending: false })
          .order('created_at', { ascending: false }),
      ]);

      if (evRes.error) throw evRes.error;
      if (movRes.error) throw movRes.error;

      for (const ev of evRes.data || []) {
        const arr = evidenciasPorPedido.get(ev.pedido_id) || [];
        arr.push(ev);
        evidenciasPorPedido.set(ev.pedido_id, arr);
      }

      for (const mov of movRes.data || []) {
        const arr = movimientosPorPedido.get(mov.pedido_id) || [];
        arr.push({
          id: mov.id,
          pedido_id: mov.pedido_id,
          tipo: mov.tipo,
          monto: Number(mov.monto) || 0,
          fecha: mov.fecha,
          metodo_pago: mov.metodo_pago || null,
          nota: mov.nota || null,
          created_at: mov.created_at || null,
          categoria_nombre: extraerNombreRelacion((mov as any).categorias, 'Sin categoría'),
        });
        movimientosPorPedido.set(mov.pedido_id, arr);
      }
    }

    const lealtadMap = LealtadService.reconstruirLealtadHistorial(
      pedidosList,
      cliente.apto_promociones !== false
    );

    let pedidosActivos = 0;
    let pedidosEntregados = 0;
    let pedidosCancelados = 0;
    let totalFacturado = 0;
    let totalCobradoGlobal = 0;
    let saldoPendienteTotal = 0;
    let totalDescuentosGastados = 0;
    let canjesRealizados = 0;
    let totalMonederoAcumulado = 0;
    let totalFotos = 0;

    const pedidosEnriquecidos = pedidosList.map((p) => {
      const evidencias = evidenciasPorPedido.get(p.id) || [];
      const movimientos = movimientosPorPedido.get(p.id) || [];
      const lealtad = lealtadMap.get(p.id) || {
        monedero_ganado: 0,
        monedero_ganado_exacto: true,
        descuento_aplicado: Math.max(0, Number(p.descuento_aplicado) || 0),
        promo_canjeada: Boolean(Number(p.descuento_aplicado) > 0),
        fecha_promo_canjeada: null,
        fecha_promo_exacta: false,
        tope_alcanzado: false,
      };

      const cobradoPedido = redondearDosDecimales(
        movimientos.reduce((sum, m) => {
          const val = Number(m.monto) || 0;
          return m.tipo === 'egreso' ? sum - val : sum + val;
        }, 0)
      );

      totalFotos += evidencias.length;
      totalCobradoGlobal += cobradoPedido;

      if (p.estado === 'cancelado') {
        pedidosCancelados += 1;
      } else {
        if (p.estado === 'entregado') pedidosEntregados += 1;
        else if (ESTADOS_ACTIVOS_PEDIDO.has(p.estado)) pedidosActivos += 1;

        totalFacturado += Number(p.monto_total) || 0;
        saldoPendienteTotal += Math.max(0, Number(p.saldo_pendiente) || 0);
        totalDescuentosGastados += lealtad.descuento_aplicado;
        if (lealtad.descuento_aplicado > 0) canjesRealizados += 1;
        totalMonederoAcumulado += lealtad.monedero_ganado;
      }

      return {
        id: p.id,
        folio: p.folio,
        descripcion: p.descripcion || '',
        estado: p.estado,
        monto_total: Number(p.monto_total) || 0,
        saldo_pendiente: Math.max(0, Number(p.saldo_pendiente) || 0),
        descuento_aplicado: lealtad.descuento_aplicado,
        promo_canjeada: lealtad.promo_canjeada,
        puntos_generados: Boolean(p.puntos_generados),
        monedero_ganado: lealtad.monedero_ganado,
        monedero_ganado_exacto: lealtad.monedero_ganado_exacto,
        fecha_promo_canjeada: lealtad.fecha_promo_canjeada,
        fecha_promo_exacta: lealtad.fecha_promo_exacta,
        tope_alcanzado: lealtad.tope_alcanzado,
        fecha_entrega_estimada: p.fecha_entrega_estimada || null,
        fecha_entregado: p.fecha_entregado || null,
        created_at: p.created_at,
        updated_at: p.updated_at || null,
        sucursal_id: p.sucursal_id || null,
        sucursal_nombre: extraerNombreRelacion(p.sucursales, 'Sin sucursal'),
        total_cobrado: cobradoPedido,
        evidencias,
        movimientos,
      };
    });

    const monederoActual = Math.min(
      LealtadService.MONEDERO_MAX,
      Math.max(0, Number(cliente.monedero) || 0)
    );
    const contadorServicios = Math.max(0, Number(cliente.contador_servicios) || 0);

    return {
      cliente,
      resumen: {
        total_pedidos: pedidosList.length,
        pedidos_activos: pedidosActivos,
        pedidos_entregados: pedidosEntregados,
        pedidos_cancelados: pedidosCancelados,
        total_facturado: redondearDosDecimales(totalFacturado),
        total_cobrado: redondearDosDecimales(totalCobradoGlobal),
        saldo_pendiente_total: redondearDosDecimales(saldoPendienteTotal),
        total_descuentos_gastados: redondearDosDecimales(totalDescuentosGastados),
        canjes_realizados: canjesRealizados,
        total_monedero_acumulado: redondearDosDecimales(totalMonederoAcumulado),
        total_fotos: totalFotos,
        monedero_actual: redondearDosDecimales(monederoActual),
        monedero_max: LealtadService.MONEDERO_MAX,
        contador_servicios: contadorServicios,
        servicios_en_ciclo: LealtadService.calcularServiciosEnCiclo(monederoActual, contadorServicios),
      },
      pedidos: pedidosEnriquecidos,
    };
  }

  static async crearCliente(org_id: string, body: any) {
    const { nombre, telefono, email, direccion, permite_whatsapp, frecuencia_recordatorio, apto_promociones } = body;

    let telNormalizado: string;
    try {
      telNormalizado = this.normalizarYValidarTelefono(telefono);
    } catch (e: any) {
      const err: any = new Error(e.message);
      err.status = 400;
      throw err;
    }

    const { data: existing, error: existError } = await supabaseAdmin
      .from('clientes')
      .select('id')
      .eq('org_id', org_id)
      .eq('telefono', telNormalizado);

    if (existError && existError.code !== 'PGRST116') throw existError;
    if (existing && existing.length > 0) {
      const err: any = new Error('El número de teléfono ya está registrado para otro cliente');
      err.status = 400;
      throw err;
    }

    const ubicacion = normalizarUbicacionCliente(body || {});
    const payload: Record<string, any> = {
      org_id,
      nombre,
      telefono: telNormalizado,
      email,
      direccion,
      permite_whatsapp: permite_whatsapp ?? true,
      frecuencia_recordatorio: frecuencia_recordatorio ?? 15,
      apto_promociones: apto_promociones ?? false,
      ultima_visita: new Date().toISOString(),
      ...ubicacion,
    };

    let { data, error } = await supabaseAdmin
      .from('clientes')
      .insert(payload)
      .select()
      .single();

    if (error && esErrorTablaOColumnaFaltante(error)) {
      const { latitud: _lat, longitud: _lng, ubicacion_actualizada_at: _ua, ...fallbackPayload } = payload;
      const retry = await supabaseAdmin
        .from('clientes')
        .insert(fallbackPayload)
        .select()
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error) throw error;
    return data;
  }

  static async actualizarCliente(id: string, org_id: string, body: any) {
    const { id: _, org_id: __, created_at, ...rawUpdates } = body;
    const ubicacion = normalizarUbicacionCliente(rawUpdates || {});
    const updates: Record<string, any> = { ...rawUpdates, ...ubicacion };

    if (updates.telefono) {
      let telNormalizado: string;
      try {
        telNormalizado = this.normalizarYValidarTelefono(updates.telefono);
      } catch (e: any) {
        const err: any = new Error(e.message);
        err.status = 400;
        throw err;
      }

      const { data: existing, error: existError } = await supabaseAdmin
        .from('clientes')
        .select('id')
        .eq('org_id', org_id)
        .eq('telefono', telNormalizado)
        .neq('id', id);

      if (existError && existError.code !== 'PGRST116') throw existError;
      if (existing && existing.length > 0) {
        const err: any = new Error('El número de teléfono ya está registrado para otro cliente');
        err.status = 400;
        throw err;
      }

      updates.telefono = telNormalizado;
    }

    let { data, error } = await supabaseAdmin
      .from('clientes')
      .update(updates)
      .eq('id', id)
      .eq('org_id', org_id)
      .select()
      .single();

    if (error && esErrorTablaOColumnaFaltante(error)) {
      const { latitud: _lat, longitud: _lng, ubicacion_actualizada_at: _ua, ...fallbackUpdates } = updates;
      const retry = await supabaseAdmin
        .from('clientes')
        .update(fallbackUpdates)
        .eq('id', id)
        .eq('org_id', org_id)
        .select()
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error) throw error;
    return data;
  }

  static async eliminarCliente(id: string, org_id: string) {
    const { error } = await supabaseAdmin
      .from('clientes')
      .delete()
      .eq('id', id)
      .eq('org_id', org_id);

    if (error) throw error;
  }
}


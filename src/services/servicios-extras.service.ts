import { supabaseAdmin } from '../lib/supabase';
import {
  CATEGORIAS_SERVICIO,
  CategoriaServicio,
  ServiciosValidationError,
  esErrorTablaOColumnaFaltante,
} from './servicios.types';

export { esErrorTablaOColumnaFaltante };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_EXTRA_ICONO = 'auto_awesome';
const MAX_NOMBRE_LEN = 80;
const MAX_DESC_LEN = 160;
const MAX_ICONO_LEN = 40;

const SELECT_REGLAS_COLUMNS = 'id, org_id, categoria, activo, cargo_extra, created_at, updated_at';
const SELECT_EXTRAS_COLUMNS_BASE =
  'id, org_id, nombre, descripcion, tipo_cobro, precio, icono, orden, activo, disponible_cliente, created_at, updated_at';
const SELECT_EXTRAS_COLUMNS_EXT =
  'id, org_id, nombre, descripcion, tipo_cobro, precio, icono, orden, activo, disponible_cliente, etapa_limite_cliente, requiere_direccion, created_at, updated_at';

export const TIPOS_COBRO_EXTRA = ['fijo', 'kg'] as const;
export type TipoCobroExtra = (typeof TIPOS_COBRO_EXTRA)[number];

export const ETAPAS_LIMITE_EXTRA = ['recibido', 'listo'] as const;
export type EtapaLimiteExtra = (typeof ETAPAS_LIMITE_EXTRA)[number];

const ESTADOS_ACTIVOS_EXTRA_LISTO: ReadonlySet<string> = new Set([
  'recibido',
  'lavando',
  'secando',
  'doblando',
  'listo',
  'en_proceso',
]);

export function extraEditableEnEstado(
  etapaLimite: EtapaLimiteExtra,
  estadoPedido: string | null | undefined
): boolean {
  const est = typeof estadoPedido === 'string' ? estadoPedido.trim().toLowerCase() : '';
  if (etapaLimite === 'listo') {
    return ESTADOS_ACTIVOS_EXTRA_LISTO.has(est);
  }
  return est === 'recibido';
}

export interface ExpressReglaCategoria {
  id?: string;
  org_id: string;
  categoria: CategoriaServicio;
  activo: boolean;
  cargo_extra: number;
  created_at?: string;
  updated_at?: string;
}

export interface ExpressReglaInput {
  categoria: CategoriaServicio;
  activo: boolean;
  cargo_extra: number;
}

export interface ServicioExtraCatalogo {
  id: string;
  org_id: string;
  nombre: string;
  descripcion: string | null;
  tipo_cobro: TipoCobroExtra;
  precio: number;
  icono: string;
  orden: number;
  activo: boolean;
  disponible_cliente: boolean;
  etapa_limite_cliente: EtapaLimiteExtra;
  requiere_direccion: boolean;
  created_at: string;
  updated_at: string;
}

export interface ServicioExtraCreateInput {
  nombre: string;
  descripcion?: string | null;
  tipo_cobro: TipoCobroExtra;
  precio: number;
  icono?: string;
  orden?: number;
  activo?: boolean;
  disponible_cliente?: boolean;
  etapa_limite_cliente?: EtapaLimiteExtra;
  requiere_direccion?: boolean;
}

export type ServicioExtraUpdateInput = Partial<ServicioExtraCreateInput>;

export interface PedidoExtraAplicado {
  id: string;
  nombre: string;
  tipo_cobro: TipoCobroExtra;
  precio_unitario: number;
  cantidad_kg?: number | null;
  monto: number;
  requiere_direccion?: boolean;
  origen?: 'admin' | 'cliente';
  agregado_at?: string | null;
}

export interface SeedExtrasResult {
  inserted: number;
  skipped: number;
  extras: ServicioExtraCatalogo[];
}

export const SERVICIOS_EXTRAS_BASE: ReadonlyArray<ServicioExtraCreateInput> = [
  {
    nombre: 'Perlas aromatizantes',
    descripcion: 'Aroma fresco y duradero para tus prendas durante todo el ciclo.',
    tipo_cobro: 'fijo',
    precio: 20,
    icono: 'auto_awesome',
    orden: 10,
    activo: true,
    disponible_cliente: true,
    etapa_limite_cliente: 'recibido',
    requiere_direccion: false,
  },
  {
    nombre: 'Servicio a domicilio (Entrega)',
    descripcion: 'Llevamos tu ropa limpia y doblada hasta la puerta de tu domicilio.',
    tipo_cobro: 'fijo',
    precio: 25,
    icono: 'local_shipping',
    orden: 20,
    activo: true,
    disponible_cliente: true,
    etapa_limite_cliente: 'listo',
    requiere_direccion: true,
  },
  {
    nombre: 'Recolección a domicilio',
    descripcion: 'Recogemos tus prendas directamente en tu domicilio.',
    tipo_cobro: 'fijo',
    precio: 15,
    icono: 'two_wheeler',
    orden: 30,
    activo: true,
    disponible_cliente: false,
    etapa_limite_cliente: 'recibido',
    requiere_direccion: true,
  },
];

function round2(valor: number): number {
  const redondeado = Math.round(valor * 100) / 100;
  return redondeado === 0 ? 0 : redondeado;
}

function esRegistro(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor);
}

function esErrorUnicidadPostgres(error: unknown): boolean {
  return esRegistro(error) && error.code === '23505';
}

function parsearFiltroBooleanoOpcional(raw: unknown, nombreParam: string): boolean | undefined {
  const candidato = Array.isArray(raw) ? (raw.length > 0 ? raw[0] : undefined) : raw;
  if (candidato === undefined || candidato === null) return undefined;
  if (typeof candidato === 'boolean') return candidato;
  if (typeof candidato === 'number') {
    if (candidato === 1) return true;
    if (candidato === 0) return false;
    throw new ServiciosValidationError(400, `El parámetro ${nombreParam} debe ser 1, 0, true o false.`);
  }
  if (typeof candidato === 'string') {
    const limpio = candidato.trim().toLowerCase();
    if (limpio === '') return undefined;
    if (limpio === '1' || limpio === 'true') return true;
    if (limpio === '0' || limpio === 'false') return false;
  }
  throw new ServiciosValidationError(400, `El parámetro ${nombreParam} debe ser 1, 0, true o false.`);
}

function validarOrgId(orgId: string): string {
  if (typeof orgId !== 'string' || !orgId.trim()) {
    throw new ServiciosValidationError(400, 'La organización es requerida.');
  }
  return orgId.trim();
}

function validarExtraId(id: string): string {
  const limpio = typeof id === 'string' ? id.trim() : '';
  if (!UUID_RE.test(limpio)) {
    throw new ServiciosValidationError(400, 'El identificador del servicio extra debe ser un UUID válido.');
  }
  return limpio;
}

function normalizarNumero(valor: unknown): number {
  if (valor === null || valor === undefined || valor === '') return 0;
  const num = Number(valor);
  return Number.isFinite(num) && num >= 0 ? round2(num) : 0;
}

function mapearFilaExtra(raw: unknown): ServicioExtraCatalogo {
  if (!esRegistro(raw) || typeof raw.id !== 'string' || typeof raw.org_id !== 'string') {
    throw new Error('Respuesta inválida al leer servicio extra desde base de datos.');
  }
  const tipoRaw = typeof raw.tipo_cobro === 'string' ? raw.tipo_cobro.trim().toLowerCase() : 'fijo';
  const tipoCobro: TipoCobroExtra = tipoRaw === 'kg' ? 'kg' : 'fijo';
  const etapaRaw =
    typeof raw.etapa_limite_cliente === 'string'
      ? raw.etapa_limite_cliente.trim().toLowerCase()
      : 'recibido';
  const etapaLimite: EtapaLimiteExtra = etapaRaw === 'listo' ? 'listo' : 'recibido';
  const ordenNum = Number(raw.orden);
  const orden = Number.isFinite(ordenNum) && ordenNum >= 0 ? Math.floor(ordenNum) : 0;

  return {
    id: raw.id,
    org_id: raw.org_id,
    nombre: typeof raw.nombre === 'string' ? raw.nombre.trim() : '',
    descripcion:
      typeof raw.descripcion === 'string' && raw.descripcion.trim().length > 0
        ? raw.descripcion.trim()
        : null,
    tipo_cobro: tipoCobro,
    precio: normalizarNumero(raw.precio),
    icono:
      typeof raw.icono === 'string' && raw.icono.trim().length > 0
        ? raw.icono.trim()
        : DEFAULT_EXTRA_ICONO,
    orden,
    activo: typeof raw.activo === 'boolean' ? raw.activo : true,
    disponible_cliente:
      typeof raw.disponible_cliente === 'boolean' ? raw.disponible_cliente : false,
    etapa_limite_cliente: etapaLimite,
    requiere_direccion:
      typeof raw.requiere_direccion === 'boolean' ? raw.requiere_direccion : false,
    created_at: typeof raw.created_at === 'string' ? raw.created_at : '',
    updated_at: typeof raw.updated_at === 'string' ? raw.updated_at : '',
  };
}

function ordenarExtras(lista: ReadonlyArray<ServicioExtraCatalogo>): ServicioExtraCatalogo[] {
  return [...lista].sort((a, b) => {
    if (a.orden !== b.orden) return a.orden - b.orden;
    return a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' });
  });
}

function validarNombreExtra(valor: unknown): string {
  if (typeof valor !== 'string') {
    throw new ServiciosValidationError(400, 'El nombre del servicio extra es requerido.');
  }
  const limpio = valor.trim();
  if (limpio.length < 1 || limpio.length > MAX_NOMBRE_LEN) {
    throw new ServiciosValidationError(
      400,
      'El nombre del servicio extra debe tener entre 1 y 80 caracteres.'
    );
  }
  return limpio;
}

function validarDescripcionExtra(valor: unknown): string | null {
  if (valor === undefined || valor === null) return null;
  if (typeof valor !== 'string') {
    throw new ServiciosValidationError(400, 'La descripción debe ser una cadena de texto.');
  }
  const limpio = valor.trim();
  if (limpio.length > MAX_DESC_LEN) {
    throw new ServiciosValidationError(400, 'La descripción no puede exceder 160 caracteres.');
  }
  return limpio.length > 0 ? limpio : null;
}

function validarTipoCobroExtra(valor: unknown): TipoCobroExtra {
  if (valor !== 'fijo' && valor !== 'kg') {
    throw new ServiciosValidationError(400, 'El tipo de cobro del extra debe ser fijo o kg.');
  }
  return valor;
}

function validarEtapaLimiteExtra(valor: unknown): EtapaLimiteExtra {
  if (valor === undefined) return 'recibido';
  if (valor !== 'recibido' && valor !== 'listo') {
    throw new ServiciosValidationError(
      400,
      'La etapa límite para clientes debe ser recibido o listo.'
    );
  }
  return valor;
}

function validarPrecioExtra(valor: unknown): number {
  if (typeof valor !== 'number' || !Number.isFinite(valor) || valor < 0) {
    throw new ServiciosValidationError(
      400,
      'El precio del extra debe ser un número mayor o igual a 0.'
    );
  }
  return round2(valor);
}

function validarIconoExtra(valor: unknown): string {
  if (valor === undefined) return DEFAULT_EXTRA_ICONO;
  if (typeof valor !== 'string') {
    throw new ServiciosValidationError(400, 'El ícono debe ser una cadena de texto.');
  }
  const limpio = valor.trim();
  if (limpio.length < 1 || limpio.length > MAX_ICONO_LEN) {
    throw new ServiciosValidationError(400, 'El ícono debe tener entre 1 y 40 caracteres.');
  }
  return limpio;
}

function validarOrdenExtra(valor: unknown): number {
  if (valor === undefined) return 0;
  if (typeof valor !== 'number' || !Number.isInteger(valor) || valor < 0) {
    throw new ServiciosValidationError(400, 'El orden debe ser un entero mayor o igual a 0.');
  }
  return valor;
}

export function extraerKilosDeDescripcion(descripcion: string | null | undefined): number {
  if (typeof descripcion !== 'string' || !descripcion.trim()) {
    return 0;
  }
  const segmentos = descripcion
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.startsWith('+'));

  let total = 0;
  for (const seg of segmentos) {
    const limpio = seg.replace(/\(\s*m[ií]n\.?[^)]*\)/gi, '');
    const re = /(\d+(?:\.\d+)?)\s*k(?:g|ilos?|gs)\b/gi;
    let match: RegExpExecArray | null;
    while ((match = re.exec(limpio)) !== null) {
      const val = Number(match[1]);
      if (Number.isFinite(val) && val > 0) {
        total += val;
      }
    }
  }
  return round2(total);
}

export function calcularMontoExtra(
  extra: Pick<ServicioExtraCatalogo, 'tipo_cobro' | 'precio'>,
  kilosBase: number
): { aplicable: boolean; monto: number; cantidad_kg: number | null } {
  const precio = normalizarNumero(extra.precio);
  if (extra.tipo_cobro === 'kg') {
    const safeKg = Number.isFinite(kilosBase) && kilosBase > 0 ? round2(kilosBase) : 0;
    if (safeKg <= 0) {
      return { aplicable: false, monto: 0, cantidad_kg: null };
    }
    return {
      aplicable: true,
      monto: round2(precio * safeKg),
      cantidad_kg: safeKg,
    };
  }
  return {
    aplicable: true,
    monto: precio,
    cantidad_kg: null,
  };
}

export function normalizarExtrasAplicados(raw: unknown): PedidoExtraAplicado[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const vistos = new Set<string>();
  const salida: PedidoExtraAplicado[] = [];
  for (const item of raw) {
    if (!esRegistro(item) || typeof item.id !== 'string' || !item.id.trim()) continue;
    const id = item.id.trim();
    if (vistos.has(id)) continue;
    vistos.add(id);
    const nombre = typeof item.nombre === 'string' && item.nombre.trim() ? item.nombre.trim() : 'Extra';
    const tipo_cobro: TipoCobroExtra = item.tipo_cobro === 'kg' ? 'kg' : 'fijo';
    const precio_unitario = normalizarNumero(item.precio_unitario);
    const cantidad_kg =
      tipo_cobro === 'kg' && item.cantidad_kg !== null && item.cantidad_kg !== undefined
        ? normalizarNumero(item.cantidad_kg)
        : null;
    const monto = normalizarNumero(item.monto);
    const origen = item.origen === 'cliente' ? 'cliente' : 'admin';
    salida.push({
      id,
      nombre,
      tipo_cobro,
      precio_unitario,
      cantidad_kg,
      monto,
      ...(typeof item.requiere_direccion === 'boolean'
        ? { requiere_direccion: item.requiere_direccion }
        : {}),
      origen,
      agregado_at: typeof item.agregado_at === 'string' ? item.agregado_at : null,
    });
  }
  return salida;
}

export function formatExtraEtiqueta(
  extra: Pick<PedidoExtraAplicado, 'nombre' | 'tipo_cobro' | 'cantidad_kg'>
): string {
  const nombre = extra.nombre.trim();
  if (extra.tipo_cobro === 'kg' && extra.cantidad_kg && extra.cantidad_kg > 0) {
    return `+ ${nombre} (${extra.cantidad_kg} kg)`;
  }
  return `+ ${nombre}`;
}

export function reconciliarDescripcionConExtras(
  descripcionActual: string | null | undefined,
  extrasActuales: ReadonlyArray<PedidoExtraAplicado>,
  extrasNuevos: ReadonlyArray<PedidoExtraAplicado>
): string {
  const texto = typeof descripcionActual === 'string' ? descripcionActual.trim() : '';
  const nombresARemover = new Set<string>(
    [...extrasActuales, ...extrasNuevos].map((e) => e.nombre.trim().toLowerCase()).filter(Boolean)
  );

  const esExtraSegmento = (segmento: string): boolean => {
    const limpio = segmento.trim();
    if (!limpio.startsWith('+')) return false;
    const sinMas = limpio.replace(/^\+\s*/, '');
    const base = sinMas.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
    return nombresARemover.has(base);
  };

  if (texto.includes('\n')) {
    const lineas = texto
      .split(/\r?\n/)
      .map((linea) =>
        linea
          .split(',')
          .map((p) => p.trim())
          .filter((p) => p.length > 0 && !esExtraSegmento(p))
          .join(', ')
      )
      .filter((linea) => linea.length > 0);

    for (const extra of extrasNuevos) {
      lineas.push(formatExtraEtiqueta(extra));
    }
    return lineas.join('\n');
  }

  const partes = texto
    ? texto
        .split(',')
        .map((p) => p.trim())
        .filter((p) => p.length > 0 && !esExtraSegmento(p))
    : [];

  for (const extra of extrasNuevos) {
    partes.push(formatExtraEtiqueta(extra));
  }

  return partes.join(', ');
}

export class ServiciosExtrasService {
  static async cargarMapaReglasExpress(
    orgId: string
  ): Promise<Map<CategoriaServicio, ExpressReglaCategoria>> {
    const orgLimpia = validarOrgId(orgId);
    const mapa = new Map<CategoriaServicio, ExpressReglaCategoria>();

    for (const cat of CATEGORIAS_SERVICIO) {
      mapa.set(cat, {
        org_id: orgLimpia,
        categoria: cat,
        activo: false,
        cargo_extra: 0,
      });
    }

    const { data, error } = await supabaseAdmin
      .from('servicio_express_reglas')
      .select(SELECT_REGLAS_COLUMNS)
      .eq('org_id', orgLimpia);

    if (error) {
      if (esErrorTablaOColumnaFaltante(error)) {
        return mapa;
      }
      throw error;
    }

    if (Array.isArray(data)) {
      for (const row of data) {
        if (!esRegistro(row) || typeof row.categoria !== 'string') continue;
        const cat = row.categoria.trim() as CategoriaServicio;
        if (!mapa.has(cat)) continue;
        mapa.set(cat, {
          id: typeof row.id === 'string' ? row.id : undefined,
          org_id: orgLimpia,
          categoria: cat,
          activo: Boolean(row.activo),
          cargo_extra: normalizarNumero(row.cargo_extra),
          created_at: typeof row.created_at === 'string' ? row.created_at : undefined,
          updated_at: typeof row.updated_at === 'string' ? row.updated_at : undefined,
        });
      }
    }

    return mapa;
  }

  static async listarReglasExpress(orgId: string): Promise<ExpressReglaCategoria[]> {
    const mapa = await this.cargarMapaReglasExpress(orgId);
    return CATEGORIAS_SERVICIO.map((cat) => mapa.get(cat)!);
  }

  static async guardarReglasExpress(
    orgId: string,
    reglasInput: ReadonlyArray<ExpressReglaInput>
  ): Promise<ExpressReglaCategoria[]> {
    const orgLimpia = validarOrgId(orgId);
    const dedup = new Map<CategoriaServicio, ExpressReglaInput>();

    for (const item of reglasInput) {
      if (!CATEGORIAS_SERVICIO.includes(item.categoria)) {
        throw new ServiciosValidationError(400, `Categoría inválida: ${item.categoria}`);
      }
      const cargo = Number(item.cargo_extra);
      if (!Number.isFinite(cargo) || cargo < 0) {
        throw new ServiciosValidationError(
          400,
          'El recargo Express debe ser un número mayor o igual a 0.'
        );
      }
      dedup.set(item.categoria, {
        categoria: item.categoria,
        activo: Boolean(item.activo),
        cargo_extra: round2(cargo),
      });
    }

    const nowIso = new Date().toISOString();
    const payload = Array.from(dedup.values()).map((r) => ({
      org_id: orgLimpia,
      categoria: r.categoria,
      activo: r.activo,
      cargo_extra: r.cargo_extra,
      updated_at: nowIso,
    }));

    const { error } = await supabaseAdmin
      .from('servicio_express_reglas')
      .upsert(payload, { onConflict: 'org_id,categoria' });

    if (error) {
      if (esErrorTablaOColumnaFaltante(error)) {
        throw new ServiciosValidationError(
          400,
          'Falta aplicar la migración SQL 005_express_y_servicios_extras.sql en la base de datos.'
        );
      }
      throw error;
    }

    return this.listarReglasExpress(orgLimpia);
  }

  static async listarExtras(
    orgId: string,
    filters: { activo?: unknown; disponible_cliente?: unknown } = {}
  ): Promise<ServicioExtraCatalogo[]> {
    const orgLimpia = validarOrgId(orgId);
    const activo = parsearFiltroBooleanoOpcional(filters.activo, 'activo');
    const disponibleCliente = parsearFiltroBooleanoOpcional(
      filters.disponible_cliente,
      'disponible_cliente'
    );

    const construir = (cols: string) => {
      let query = supabaseAdmin.from('servicios_extras').select(cols).eq('org_id', orgLimpia);
      if (activo !== undefined) query = query.eq('activo', activo);
      if (disponibleCliente !== undefined) query = query.eq('disponible_cliente', disponibleCliente);
      return query;
    };

    const first = await construir(SELECT_EXTRAS_COLUMNS_EXT);
    let data: unknown = first.data;
    let error = first.error;

    if (error && esErrorTablaOColumnaFaltante(error)) {
      const fallback = await construir(SELECT_EXTRAS_COLUMNS_BASE);
      data = fallback.data;
      error = fallback.error;
    }

    if (error) {
      if (esErrorTablaOColumnaFaltante(error)) {
        return [];
      }
      throw error;
    }

    const lista = Array.isArray(data) ? data.map((row) => mapearFilaExtra(row)) : [];
    return ordenarExtras(lista);
  }

  static async crearExtra(
    orgId: string,
    input: ServicioExtraCreateInput
  ): Promise<ServicioExtraCatalogo> {
    const orgLimpia = validarOrgId(orgId);
    const nombre = validarNombreExtra(input.nombre);
    const descripcion = validarDescripcionExtra(input.descripcion);
    const tipoCobro = validarTipoCobroExtra(input.tipo_cobro);
    const precio = validarPrecioExtra(input.precio);
    const icono = validarIconoExtra(input.icono);
    const orden = validarOrdenExtra(input.orden);
    const activo = input.activo === undefined ? true : Boolean(input.activo);
    const disponibleCliente =
      input.disponible_cliente === undefined ? false : Boolean(input.disponible_cliente);
    const etapaLimite = validarEtapaLimiteExtra(input.etapa_limite_cliente);
    const requiereDireccion = Boolean(input.requiere_direccion);

    const baseRow = {
      org_id: orgLimpia,
      nombre,
      descripcion,
      tipo_cobro: tipoCobro,
      precio,
      icono,
      orden,
      activo,
      disponible_cliente: disponibleCliente,
    };

    const first = await supabaseAdmin
      .from('servicios_extras')
      .insert({
        ...baseRow,
        etapa_limite_cliente: etapaLimite,
        requiere_direccion: requiereDireccion,
      })
      .select(SELECT_EXTRAS_COLUMNS_EXT)
      .single();

    let data: unknown = first.data;
    let error = first.error;

    if (error && esErrorTablaOColumnaFaltante(error)) {
      const retry = await supabaseAdmin
        .from('servicios_extras')
        .insert(baseRow)
        .select(SELECT_EXTRAS_COLUMNS_BASE)
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      if (esErrorUnicidadPostgres(error)) {
        throw new ServiciosValidationError(409, 'Ya existe un servicio extra con ese nombre.');
      }
      if (esErrorTablaOColumnaFaltante(error)) {
        throw new ServiciosValidationError(
          400,
          'Falta aplicar las migraciones SQL 005/006 en la base de datos.'
        );
      }
      throw error;
    }

    return mapearFilaExtra(data);
  }

  static async actualizarExtra(
    orgId: string,
    id: string,
    input: ServicioExtraUpdateInput
  ): Promise<ServicioExtraCatalogo> {
    const orgLimpia = validarOrgId(orgId);
    const idLimpio = validarExtraId(id);

    const firstFetch = await supabaseAdmin
      .from('servicios_extras')
      .select(SELECT_EXTRAS_COLUMNS_EXT)
      .eq('id', idLimpio)
      .eq('org_id', orgLimpia)
      .maybeSingle();

    let existenteRaw: unknown = firstFetch.data;
    let fetchErr = firstFetch.error;
    let soportaExt = true;

    if (fetchErr && esErrorTablaOColumnaFaltante(fetchErr)) {
      soportaExt = false;
      const retryFetch = await supabaseAdmin
        .from('servicios_extras')
        .select(SELECT_EXTRAS_COLUMNS_BASE)
        .eq('id', idLimpio)
        .eq('org_id', orgLimpia)
        .maybeSingle();
      existenteRaw = retryFetch.data;
      fetchErr = retryFetch.error;
    }

    if (fetchErr) throw fetchErr;
    if (!existenteRaw) {
      throw new ServiciosValidationError(404, 'Servicio extra no encontrado.');
    }

    const existente = mapearFilaExtra(existenteRaw);
    const baseUpdate = {
      nombre: input.nombre !== undefined ? validarNombreExtra(input.nombre) : existente.nombre,
      descripcion:
        input.descripcion !== undefined
          ? validarDescripcionExtra(input.descripcion)
          : existente.descripcion,
      tipo_cobro:
        input.tipo_cobro !== undefined
          ? validarTipoCobroExtra(input.tipo_cobro)
          : existente.tipo_cobro,
      precio: input.precio !== undefined ? validarPrecioExtra(input.precio) : existente.precio,
      icono: input.icono !== undefined ? validarIconoExtra(input.icono) : existente.icono,
      orden: input.orden !== undefined ? validarOrdenExtra(input.orden) : existente.orden,
      activo: input.activo !== undefined ? Boolean(input.activo) : existente.activo,
      disponible_cliente:
        input.disponible_cliente !== undefined
          ? Boolean(input.disponible_cliente)
          : existente.disponible_cliente,
      updated_at: new Date().toISOString(),
    };

    const extUpdate = {
      ...baseUpdate,
      etapa_limite_cliente:
        input.etapa_limite_cliente !== undefined
          ? validarEtapaLimiteExtra(input.etapa_limite_cliente)
          : existente.etapa_limite_cliente,
      requiere_direccion:
        input.requiere_direccion !== undefined
          ? Boolean(input.requiere_direccion)
          : existente.requiere_direccion,
    };

    const firstUpd = soportaExt
      ? await supabaseAdmin
          .from('servicios_extras')
          .update(extUpdate)
          .eq('id', idLimpio)
          .eq('org_id', orgLimpia)
          .select(SELECT_EXTRAS_COLUMNS_EXT)
          .maybeSingle()
      : await supabaseAdmin
          .from('servicios_extras')
          .update(baseUpdate)
          .eq('id', idLimpio)
          .eq('org_id', orgLimpia)
          .select(SELECT_EXTRAS_COLUMNS_BASE)
          .maybeSingle();

    let actualizadoRaw: unknown = firstUpd.data;
    let updateErr = firstUpd.error;

    if (updateErr && esErrorTablaOColumnaFaltante(updateErr)) {
      const retryUpd = await supabaseAdmin
        .from('servicios_extras')
        .update(baseUpdate)
        .eq('id', idLimpio)
        .eq('org_id', orgLimpia)
        .select(SELECT_EXTRAS_COLUMNS_BASE)
        .maybeSingle();
      actualizadoRaw = retryUpd.data;
      updateErr = retryUpd.error;
    }

    if (updateErr) {
      if (esErrorUnicidadPostgres(updateErr)) {
        throw new ServiciosValidationError(409, 'Ya existe un servicio extra con ese nombre.');
      }
      throw updateErr;
    }

    if (!actualizadoRaw) {
      throw new ServiciosValidationError(404, 'Servicio extra no encontrado.');
    }

    return mapearFilaExtra(actualizadoRaw);
  }

  static async eliminarExtra(orgId: string, id: string): Promise<{ ok: true }> {
    const orgLimpia = validarOrgId(orgId);
    const idLimpio = validarExtraId(id);

    const { data, error } = await supabaseAdmin
      .from('servicios_extras')
      .delete()
      .eq('id', idLimpio)
      .eq('org_id', orgLimpia)
      .select('id');

    if (error) throw error;
    if (!Array.isArray(data) || data.length === 0) {
      throw new ServiciosValidationError(404, 'Servicio extra no encontrado.');
    }
    return { ok: true };
  }

  static async seedExtrasBase(orgId: string): Promise<SeedExtrasResult> {
    const orgLimpia = validarOrgId(orgId);
    const existentes = await this.listarExtras(orgLimpia);
    const claves = new Set(existentes.map((e) => e.nombre.trim().toLowerCase()));

    const faltantesExt = SERVICIOS_EXTRAS_BASE.filter(
      (base) => !claves.has(base.nombre.trim().toLowerCase())
    ).map((base) => ({
      org_id: orgLimpia,
      nombre: base.nombre.trim(),
      descripcion: base.descripcion?.trim() || null,
      tipo_cobro: base.tipo_cobro,
      precio: round2(base.precio),
      icono: base.icono ?? DEFAULT_EXTRA_ICONO,
      orden: base.orden ?? 0,
      activo: base.activo ?? true,
      disponible_cliente: base.disponible_cliente ?? false,
      etapa_limite_cliente: base.etapa_limite_cliente ?? 'recibido',
      requiere_direccion: Boolean(base.requiere_direccion),
    }));

    if (faltantesExt.length === 0) {
      return {
        inserted: 0,
        skipped: SERVICIOS_EXTRAS_BASE.length,
        extras: existentes,
      };
    }

    const first = await supabaseAdmin
      .from('servicios_extras')
      .insert(faltantesExt)
      .select(SELECT_EXTRAS_COLUMNS_EXT);

    let insertadosRaw: unknown = first.data;
    let error = first.error;

    if (error && esErrorTablaOColumnaFaltante(error)) {
      const faltantesBase = faltantesExt.map(
        ({ etapa_limite_cliente: _e, requiere_direccion: _r, ...rest }) => rest
      );
      const retry = await supabaseAdmin
        .from('servicios_extras')
        .insert(faltantesBase)
        .select(SELECT_EXTRAS_COLUMNS_BASE);
      insertadosRaw = retry.data;
      error = retry.error;
    }

    if (error) {
      if (esErrorTablaOColumnaFaltante(error)) {
        throw new ServiciosValidationError(
          400,
          'Falta aplicar las migraciones SQL 005/006 en la base de datos.'
        );
      }
      if (esErrorUnicidadPostgres(error)) {
        throw new ServiciosValidationError(409, 'Conflicto al cargar servicios extra sugeridos.');
      }
      throw error;
    }

    const insertados = Array.isArray(insertadosRaw) ? insertadosRaw.map(mapearFilaExtra) : [];
    return {
      inserted: insertados.length,
      skipped: SERVICIOS_EXTRAS_BASE.length - faltantesExt.length,
      extras: ordenarExtras([...existentes, ...insertados]),
    };
  }
}

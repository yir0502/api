import { supabaseAdmin } from '../lib/supabase';
import { escapeLike } from '../lib/validate';
import {
  CATEGORIAS_SERVICIO,
  CategoriaServicio,
  EXPRESS_MODOS_SERVICIO,
  ExpressModoServicio,
  ServiciosValidationError,
  TIPOS_COBRO_SERVICIO,
  TipoCobroServicio,
  esErrorTablaOColumnaFaltante,
} from './servicios.types';
import {
  ExpressReglaCategoria,
  ServiciosExtrasService,
} from './servicios-extras.service';

export {
  CATEGORIAS_SERVICIO,
  TIPOS_COBRO_SERVICIO,
  EXPRESS_MODOS_SERVICIO,
  ServiciosValidationError,
};
export type { CategoriaServicio, TipoCobroServicio, ExpressModoServicio };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_ICONO = 'local_laundry_service';
const MAX_NOMBRE_LEN = 80;
const MAX_VARIANTE_LEN = 60;
const MAX_ICONO_LEN = 40;
const MAX_BUSQUEDA_LEN = 100;
const SELECT_SERVICIOS_COLUMNS =
  'id, org_id, nombre, variante, categoria, tipo_cobro, precio, minimo_kg, icono, orden, activo, created_at, updated_at';
const SELECT_SERVICIOS_COLUMNS_EXTENDED =
  'id, org_id, nombre, variante, categoria, tipo_cobro, precio, minimo_kg, icono, orden, activo, express_modo, express_cargo, created_at, updated_at';

const CATEGORIAS_SET: ReadonlySet<string> = new Set<string>(CATEGORIAS_SERVICIO);
const TIPOS_COBRO_SET: ReadonlySet<string> = new Set<string>(TIPOS_COBRO_SERVICIO);
const EXPRESS_MODOS_SET: ReadonlySet<string> = new Set<string>(EXPRESS_MODOS_SERVICIO);

export interface ServicioCatalogo {
  id: string;
  org_id: string;
  nombre: string;
  variante: string | null;
  categoria: CategoriaServicio;
  tipo_cobro: TipoCobroServicio;
  precio: number;
  minimo_kg: number | null;
  icono: string;
  orden: number;
  activo: boolean;
  express_modo: ExpressModoServicio;
  express_cargo: number | null;
  express_habilitado: boolean;
  express_extra: number;
  created_at: string;
  updated_at: string;
}

export interface ServicioCreateInput {
  nombre: string;
  variante?: string | null;
  categoria: CategoriaServicio;
  tipo_cobro: TipoCobroServicio;
  precio: number;
  minimo_kg?: number | null;
  icono?: string;
  orden?: number;
  activo?: boolean;
  express_modo?: ExpressModoServicio;
  express_cargo?: number | null;
}

export interface ServicioUpdateInput {
  nombre?: string;
  variante?: string | null;
  categoria?: CategoriaServicio;
  tipo_cobro?: TipoCobroServicio;
  precio?: number;
  minimo_kg?: number | null;
  icono?: string;
  orden?: number;
  activo?: boolean;
  express_modo?: ExpressModoServicio;
  express_cargo?: number | null;
}

export interface ListarServiciosFilters {
  activo?: unknown;
  categoria?: unknown;
  tipo_cobro?: unknown;
  q?: unknown;
}

export interface SeedServiciosResult {
  inserted: number;
  skipped: number;
  servicios: ServicioCatalogo[];
}

export const SERVICIOS_CATALOGO_BASE: ReadonlyArray<ServicioCreateInput> = [
  {
    nombre: 'Lavado normal',
    variante: null,
    categoria: 'por_kilo',
    tipo_cobro: 'kg',
    precio: 22,
    minimo_kg: 3,
    icono: 'local_laundry_service',
    orden: 10,
    activo: true,
  },
  {
    nombre: 'Lavado express',
    variante: null,
    categoria: 'por_kilo',
    tipo_cobro: 'kg',
    precio: 35,
    minimo_kg: 3,
    icono: 'bolt',
    orden: 20,
    activo: true,
  },
  {
    nombre: 'Solo secado',
    variante: null,
    categoria: 'por_kilo',
    tipo_cobro: 'kg',
    precio: 15,
    minimo_kg: 3,
    icono: 'air',
    orden: 30,
    activo: true,
  },
  {
    nombre: 'Cobija ligera',
    variante: 'Individual',
    categoria: 'cobijas',
    tipo_cobro: 'pieza',
    precio: 55,
    minimo_kg: null,
    icono: 'bed',
    orden: 100,
    activo: true,
  },
  {
    nombre: 'Cobija ligera',
    variante: 'Matrimonial',
    categoria: 'cobijas',
    tipo_cobro: 'pieza',
    precio: 70,
    minimo_kg: null,
    icono: 'bed',
    orden: 110,
    activo: true,
  },
  {
    nombre: 'Cobija ligera',
    variante: 'Queen',
    categoria: 'cobijas',
    tipo_cobro: 'pieza',
    precio: 85,
    minimo_kg: null,
    icono: 'bed',
    orden: 120,
    activo: true,
  },
  {
    nombre: 'Cobija ligera',
    variante: 'King',
    categoria: 'cobijas',
    tipo_cobro: 'pieza',
    precio: 100,
    minimo_kg: null,
    icono: 'bed',
    orden: 130,
    activo: true,
  },
  {
    nombre: 'Cobija gruesa',
    variante: 'Individual',
    categoria: 'cobijas',
    tipo_cobro: 'pieza',
    precio: 75,
    minimo_kg: null,
    icono: 'bed',
    orden: 140,
    activo: true,
  },
  {
    nombre: 'Cobija gruesa',
    variante: 'Matrimonial',
    categoria: 'cobijas',
    tipo_cobro: 'pieza',
    precio: 95,
    minimo_kg: null,
    icono: 'bed',
    orden: 150,
    activo: true,
  },
  {
    nombre: 'Cobija gruesa',
    variante: 'Queen',
    categoria: 'cobijas',
    tipo_cobro: 'pieza',
    precio: 110,
    minimo_kg: null,
    icono: 'bed',
    orden: 160,
    activo: true,
  },
  {
    nombre: 'Cobija gruesa',
    variante: 'King',
    categoria: 'cobijas',
    tipo_cobro: 'pieza',
    precio: 130,
    minimo_kg: null,
    icono: 'bed',
    orden: 170,
    activo: true,
  },
  {
    nombre: 'Edredón',
    variante: 'Individual',
    categoria: 'cobijas',
    tipo_cobro: 'pieza',
    precio: 80,
    minimo_kg: null,
    icono: 'king_bed',
    orden: 180,
    activo: true,
  },
  {
    nombre: 'Edredón',
    variante: 'Matrimonial',
    categoria: 'cobijas',
    tipo_cobro: 'pieza',
    precio: 100,
    minimo_kg: null,
    icono: 'king_bed',
    orden: 190,
    activo: true,
  },
  {
    nombre: 'Edredón',
    variante: 'Queen',
    categoria: 'cobijas',
    tipo_cobro: 'pieza',
    precio: 115,
    minimo_kg: null,
    icono: 'king_bed',
    orden: 200,
    activo: true,
  },
  {
    nombre: 'Edredón',
    variante: 'King',
    categoria: 'cobijas',
    tipo_cobro: 'pieza',
    precio: 135,
    minimo_kg: null,
    icono: 'king_bed',
    orden: 210,
    activo: true,
  },
  {
    nombre: 'Tenis',
    variante: 'Niño',
    categoria: 'calzado',
    tipo_cobro: 'par',
    precio: 65,
    minimo_kg: null,
    icono: 'hiking',
    orden: 300,
    activo: true,
  },
  {
    nombre: 'Tenis',
    variante: 'Adulto',
    categoria: 'calzado',
    tipo_cobro: 'par',
    precio: 85,
    minimo_kg: null,
    icono: 'hiking',
    orden: 310,
    activo: true,
  },
  {
    nombre: 'Tenis blancos / gamuza',
    variante: 'Adulto',
    categoria: 'calzado',
    tipo_cobro: 'par',
    precio: 110,
    minimo_kg: null,
    icono: 'hiking',
    orden: 320,
    activo: true,
  },
  {
    nombre: 'Botas',
    variante: 'Adulto',
    categoria: 'calzado',
    tipo_cobro: 'par',
    precio: 120,
    minimo_kg: null,
    icono: 'hiking',
    orden: 330,
    activo: true,
  },
  {
    nombre: 'Planchado',
    variante: 'Prenda normal',
    categoria: 'otros',
    tipo_cobro: 'pieza',
    precio: 18,
    minimo_kg: null,
    icono: 'iron',
    orden: 400,
    activo: true,
  },
  {
    nombre: 'Planchado',
    variante: 'Camisa / Pantalón',
    categoria: 'otros',
    tipo_cobro: 'pieza',
    precio: 22,
    minimo_kg: null,
    icono: 'iron',
    orden: 410,
    activo: true,
  },
  {
    nombre: 'Sábanas',
    variante: 'Juego',
    categoria: 'otros',
    tipo_cobro: 'pieza',
    precio: 45,
    minimo_kg: null,
    icono: 'dry_cleaning',
    orden: 420,
    activo: true,
  },
  {
    nombre: 'Almohada',
    variante: 'Pieza',
    categoria: 'otros',
    tipo_cobro: 'pieza',
    precio: 45,
    minimo_kg: null,
    icono: 'checkroom',
    orden: 430,
    activo: true,
  },
];

function round2(valor: number): number {
  const redondeado = Math.round(valor * 100) / 100;
  return redondeado === 0 ? 0 : redondeado;
}

function esRegistro(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor);
}

function esCategoriaServicio(valor: string): valor is CategoriaServicio {
  return CATEGORIAS_SET.has(valor);
}

function esTipoCobroServicio(valor: string): valor is TipoCobroServicio {
  return TIPOS_COBRO_SET.has(valor);
}

function esErrorUnicidadPostgres(error: unknown): boolean {
  if (!esRegistro(error)) return false;
  return error.code === '23505';
}

function normalizarNumeroBD(valor: number | string | null | undefined): number {
  if (valor === null || valor === undefined || valor === '') return 0;
  const num = Number(valor);
  return Number.isFinite(num) ? round2(num) : 0;
}

function normalizarNumeroNullableBD(valor: number | string | null | undefined): number | null {
  if (valor === null || valor === undefined || valor === '') return null;
  const num = Number(valor);
  return Number.isFinite(num) ? round2(num) : null;
}

function construirClaveUnica(nombre: string, variante: string | null | undefined): string {
  const nombreNorm = nombre.trim().toLowerCase();
  const varianteNorm = typeof variante === 'string' ? variante.trim().toLowerCase() : '';
  return `${nombreNorm}::${varianteNorm}`;
}

function validarOrgId(orgId: string): string {
  if (typeof orgId !== 'string' || !orgId.trim()) {
    throw new ServiciosValidationError(400, 'La organización es requerida.');
  }
  return orgId.trim();
}

function validarServicioId(id: string): string {
  const limpio = typeof id === 'string' ? id.trim() : '';
  if (!UUID_RE.test(limpio)) {
    throw new ServiciosValidationError(400, 'El identificador del servicio debe ser un UUID válido.');
  }
  return limpio;
}

function extraerValorQuery(valor: unknown): unknown {
  if (Array.isArray(valor)) {
    return valor.length > 0 ? valor[0] : undefined;
  }
  return valor;
}

function parsearFiltroActivo(raw: unknown): boolean | undefined {
  const candidato = extraerValorQuery(raw);
  if (candidato === undefined || candidato === null) return undefined;
  if (typeof candidato === 'boolean') return candidato;
  if (typeof candidato === 'number') {
    if (candidato === 1) return true;
    if (candidato === 0) return false;
    throw new ServiciosValidationError(400, 'El parámetro activo debe ser 1, 0, true o false.');
  }
  if (typeof candidato === 'string') {
    const limpio = candidato.trim().toLowerCase();
    if (limpio === '') return undefined;
    if (limpio === '1' || limpio === 'true') return true;
    if (limpio === '0' || limpio === 'false') return false;
  }
  throw new ServiciosValidationError(400, 'El parámetro activo debe ser 1, 0, true o false.');
}

function parsearFiltroCategoria(raw: unknown): CategoriaServicio | undefined {
  const candidato = extraerValorQuery(raw);
  if (candidato === undefined || candidato === null) return undefined;
  if (typeof candidato !== 'string') {
    throw new ServiciosValidationError(
      400,
      'El parámetro categoria debe ser por_kilo, cobijas, calzado u otros.'
    );
  }
  const limpio = candidato.trim();
  if (limpio === '') return undefined;
  if (!esCategoriaServicio(limpio)) {
    throw new ServiciosValidationError(
      400,
      'El parámetro categoria debe ser por_kilo, cobijas, calzado u otros.'
    );
  }
  return limpio;
}

function parsearFiltroTipoCobro(raw: unknown): TipoCobroServicio | undefined {
  const candidato = extraerValorQuery(raw);
  if (candidato === undefined || candidato === null) return undefined;
  if (typeof candidato !== 'string') {
    throw new ServiciosValidationError(
      400,
      'El parámetro tipo_cobro debe ser kg, pieza o par.'
    );
  }
  const limpio = candidato.trim();
  if (limpio === '') return undefined;
  if (!esTipoCobroServicio(limpio)) {
    throw new ServiciosValidationError(
      400,
      'El parámetro tipo_cobro debe ser kg, pieza o par.'
    );
  }
  return limpio;
}

function parsearFiltroBusqueda(raw: unknown): string | undefined {
  const candidato = extraerValorQuery(raw);
  if (candidato === undefined || candidato === null) return undefined;
  if (typeof candidato !== 'string') {
    throw new ServiciosValidationError(400, 'El parámetro q debe ser una cadena de texto.');
  }
  const limpio = candidato.trim();
  if (limpio === '') return undefined;
  if (limpio.length > MAX_BUSQUEDA_LEN) {
    throw new ServiciosValidationError(
      400,
      'El parámetro q no puede exceder 100 caracteres.'
    );
  }
  return limpio;
}

function resolverExpressServicio(
  categoria: CategoriaServicio,
  expressModo: ExpressModoServicio,
  expressCargo: number | null,
  reglasMap?: ReadonlyMap<CategoriaServicio, ExpressReglaCategoria>
): { express_habilitado: boolean; express_extra: number } {
  if (expressModo === 'no_aplica') {
    return { express_habilitado: false, express_extra: 0 };
  }
  if (expressModo === 'personalizado') {
    const monto = expressCargo !== null && Number.isFinite(expressCargo) ? round2(expressCargo) : 0;
    return { express_habilitado: monto >= 0, express_extra: monto };
  }
  const regla = reglasMap?.get(categoria);
  if (!regla || !regla.activo) {
    return { express_habilitado: false, express_extra: 0 };
  }
  return {
    express_habilitado: true,
    express_extra: normalizarNumeroBD(regla.cargo_extra),
  };
}

function mapearFilaServicio(
  raw: unknown,
  reglasMap?: ReadonlyMap<CategoriaServicio, ExpressReglaCategoria>
): ServicioCatalogo {
  if (!esRegistro(raw) || typeof raw.id !== 'string' || typeof raw.org_id !== 'string') {
    throw new Error('Respuesta inválida al leer el servicio desde base de datos.');
  }

  const categoriaRaw = typeof raw.categoria === 'string' ? raw.categoria : '';
  const tipoCobroRaw = typeof raw.tipo_cobro === 'string' ? raw.tipo_cobro : '';
  const categoria: CategoriaServicio = esCategoriaServicio(categoriaRaw) ? categoriaRaw : 'otros';
  const tipoCobro: TipoCobroServicio = esTipoCobroServicio(tipoCobroRaw) ? tipoCobroRaw : 'pieza';

  const ordenNum =
    typeof raw.orden === 'number' || typeof raw.orden === 'string'
      ? Number(raw.orden)
      : Number.NaN;
  const orden = Number.isFinite(ordenNum) && ordenNum >= 0 ? Math.floor(ordenNum) : 0;

  const precioRaw =
    typeof raw.precio === 'number' || typeof raw.precio === 'string' ? raw.precio : null;
  const minimoKgRaw =
    typeof raw.minimo_kg === 'number' || typeof raw.minimo_kg === 'string'
      ? raw.minimo_kg
      : null;

  const expressModoRaw =
    typeof raw.express_modo === 'string' ? raw.express_modo.trim().toLowerCase() : '';
  const expressModo: ExpressModoServicio = EXPRESS_MODOS_SET.has(expressModoRaw)
    ? (expressModoRaw as ExpressModoServicio)
    : 'heredar';
  const expressCargoRaw =
    typeof raw.express_cargo === 'number' || typeof raw.express_cargo === 'string'
      ? raw.express_cargo
      : null;
  const expressCargo =
    expressModo === 'personalizado' ? normalizarNumeroNullableBD(expressCargoRaw) : null;
  const resolvedExpress = resolverExpressServicio(categoria, expressModo, expressCargo, reglasMap);

  return {
    id: raw.id,
    org_id: raw.org_id,
    nombre: typeof raw.nombre === 'string' ? raw.nombre.trim() : '',
    variante:
      typeof raw.variante === 'string' && raw.variante.trim().length > 0
        ? raw.variante.trim()
        : null,
    categoria,
    tipo_cobro: tipoCobro,
    precio: normalizarNumeroBD(precioRaw),
    minimo_kg: tipoCobro === 'kg' ? normalizarNumeroNullableBD(minimoKgRaw) : null,
    icono:
      typeof raw.icono === 'string' && raw.icono.trim().length > 0
        ? raw.icono.trim()
        : DEFAULT_ICONO,
    orden,
    activo: typeof raw.activo === 'boolean' ? raw.activo : true,
    express_modo: expressModo,
    express_cargo: expressCargo,
    express_habilitado: resolvedExpress.express_habilitado,
    express_extra: resolvedExpress.express_extra,
    created_at: typeof raw.created_at === 'string' ? raw.created_at : '',
    updated_at: typeof raw.updated_at === 'string' ? raw.updated_at : '',
  };
}

function ordenarServicios(servicios: ReadonlyArray<ServicioCatalogo>): ServicioCatalogo[] {
  return [...servicios].sort((a, b) => {
    if (a.orden !== b.orden) return a.orden - b.orden;

    const cmpNombre = a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' });
    if (cmpNombre !== 0) return cmpNombre;

    if (a.variante === null && b.variante === null) return 0;
    if (a.variante === null) return -1;
    if (b.variante === null) return 1;
    return a.variante.localeCompare(b.variante, 'es', { sensitivity: 'base' });
  });
}

function validarNombre(valor: unknown): string {
  if (typeof valor !== 'string') {
    throw new ServiciosValidationError(400, 'El nombre del servicio es requerido.');
  }
  const limpio = valor.trim();
  if (limpio.length < 1 || limpio.length > MAX_NOMBRE_LEN) {
    throw new ServiciosValidationError(
      400,
      'El nombre del servicio debe tener entre 1 y 80 caracteres.'
    );
  }
  return limpio;
}

function validarVariante(valor: unknown): string | null {
  if (valor === undefined || valor === null) return null;
  if (typeof valor !== 'string') {
    throw new ServiciosValidationError(400, 'La variante debe ser una cadena de texto.');
  }
  const limpio = valor.trim();
  if (limpio.length > MAX_VARIANTE_LEN) {
    throw new ServiciosValidationError(400, 'La variante no puede exceder 60 caracteres.');
  }
  return limpio.length > 0 ? limpio : null;
}

function validarCategoria(valor: unknown): CategoriaServicio {
  if (typeof valor !== 'string' || !esCategoriaServicio(valor)) {
    throw new ServiciosValidationError(
      400,
      'La categoría debe ser por_kilo, cobijas, calzado u otros.'
    );
  }
  return valor;
}

function validarTipoCobro(valor: unknown): TipoCobroServicio {
  if (typeof valor !== 'string' || !esTipoCobroServicio(valor)) {
    throw new ServiciosValidationError(400, 'El tipo de cobro debe ser kg, pieza o par.');
  }
  return valor;
}

function validarPrecio(valor: unknown): number {
  if (typeof valor !== 'number' || !Number.isFinite(valor) || valor < 0) {
    throw new ServiciosValidationError(
      400,
      'El precio debe ser un número válido mayor o igual a 0.'
    );
  }
  return round2(valor);
}

function validarMinimoKg(valor: unknown): number | null {
  if (valor === undefined || valor === null) return null;
  if (typeof valor !== 'number' || !Number.isFinite(valor) || valor <= 0) {
    throw new ServiciosValidationError(
      400,
      'El mínimo de kilogramos debe ser un número mayor a 0.'
    );
  }
  return round2(valor);
}

function validarIcono(valor: unknown): string {
  if (valor === undefined) return DEFAULT_ICONO;
  if (typeof valor !== 'string') {
    throw new ServiciosValidationError(400, 'El ícono debe ser una cadena de texto.');
  }
  const limpio = valor.trim();
  if (limpio.length < 1 || limpio.length > MAX_ICONO_LEN) {
    throw new ServiciosValidationError(400, 'El ícono debe tener entre 1 y 40 caracteres.');
  }
  return limpio;
}

function validarOrden(valor: unknown): number {
  if (valor === undefined) return 0;
  if (typeof valor !== 'number' || !Number.isInteger(valor) || valor < 0) {
    throw new ServiciosValidationError(
      400,
      'El orden debe ser un número entero mayor o igual a 0.'
    );
  }
  return valor;
}

function validarActivo(valor: unknown): boolean {
  if (valor === undefined) return true;
  if (typeof valor !== 'boolean') {
    throw new ServiciosValidationError(400, 'El campo activo debe ser booleano.');
  }
  return valor;
}

function validarExpressModo(valor: unknown): ExpressModoServicio {
  if (valor === undefined) return 'heredar';
  if (typeof valor !== 'string' || !EXPRESS_MODOS_SET.has(valor)) {
    throw new ServiciosValidationError(
      400,
      'El modo Express debe ser heredar, personalizado o no_aplica.'
    );
  }
  return valor as ExpressModoServicio;
}

function validarExpressCargo(valor: unknown): number | null {
  if (valor === undefined || valor === null) return null;
  if (typeof valor !== 'number' || !Number.isFinite(valor) || valor < 0) {
    throw new ServiciosValidationError(
      400,
      'El recargo Express personalizado debe ser mayor o igual a 0.'
    );
  }
  return round2(valor);
}

export async function listarServicios(
  orgId: string,
  filters: ListarServiciosFilters = {}
): Promise<ServicioCatalogo[]> {
  const orgLimpia = validarOrgId(orgId);
  const activo = parsearFiltroActivo(filters.activo);
  const categoria = parsearFiltroCategoria(filters.categoria);
  const tipoCobro = parsearFiltroTipoCobro(filters.tipo_cobro);
  const q = parsearFiltroBusqueda(filters.q);

  const construirQuery = (cols: string) => {
    let query = supabaseAdmin.from('servicios').select(cols).eq('org_id', orgLimpia);
    if (activo !== undefined) query = query.eq('activo', activo);
    if (categoria !== undefined) query = query.eq('categoria', categoria);
    if (tipoCobro !== undefined) query = query.eq('tipo_cobro', tipoCobro);
    if (q !== undefined) {
      const termino = escapeLike(q);
      query = query.or(`nombre.ilike.%${termino}%,variante.ilike.%${termino}%`);
    }
    return query.order('orden', { ascending: true }).order('nombre', { ascending: true });
  };

  const [reglasMap, resExt] = await Promise.all([
    ServiciosExtrasService.cargarMapaReglasExpress(orgLimpia),
    construirQuery(SELECT_SERVICIOS_COLUMNS_EXTENDED),
  ]);

  let data = resExt.data;
  let error = resExt.error;
  if (error && esErrorTablaOColumnaFaltante(error)) {
    const fallback = await construirQuery(SELECT_SERVICIOS_COLUMNS);
    data = fallback.data;
    error = fallback.error;
  }

  if (error) throw error;

  const filas = Array.isArray(data) ? data.map((fila) => mapearFilaServicio(fila, reglasMap)) : [];
  return ordenarServicios(filas);
}

export async function crearServicio(
  orgId: string,
  input: ServicioCreateInput
): Promise<ServicioCatalogo> {
  const orgLimpia = validarOrgId(orgId);
  if (!esRegistro(input)) {
    throw new ServiciosValidationError(400, 'El cuerpo del servicio es inválido.');
  }

  const nombre = validarNombre(input.nombre);
  const variante = validarVariante(input.variante);
  const categoria = validarCategoria(input.categoria);
  const tipoCobro = validarTipoCobro(input.tipo_cobro);
  const precio = validarPrecio(input.precio);
  const minimoKgValidado = validarMinimoKg(input.minimo_kg);
  const minimoKg = tipoCobro === 'kg' ? minimoKgValidado : null;
  const icono = validarIcono(input.icono);
  const orden = validarOrden(input.orden);
  const activo = validarActivo(input.activo);
  const expressModo = validarExpressModo(input.express_modo);
  const expressCargoValidado = validarExpressCargo(input.express_cargo);
  const expressCargo = expressModo === 'personalizado' ? (expressCargoValidado ?? 0) : null;

  const baseInsert: Record<string, unknown> = {
    org_id: orgLimpia,
    nombre,
    variante,
    categoria,
    tipo_cobro: tipoCobro,
    precio,
    minimo_kg: minimoKg,
    icono,
    orden,
    activo,
  };
  const extendedInsert: Record<string, unknown> =
    input.express_modo !== undefined || input.express_cargo !== undefined
      ? { ...baseInsert, express_modo: expressModo, express_cargo: expressCargo }
      : baseInsert;

  const reglasMap = await ServiciosExtrasService.cargarMapaReglasExpress(orgLimpia);

  const firstInsert = await supabaseAdmin
    .from('servicios')
    .insert(extendedInsert)
    .select(SELECT_SERVICIOS_COLUMNS_EXTENDED)
    .single();

  let data: unknown = firstInsert.data;
  let error = firstInsert.error;

  if (error && esErrorTablaOColumnaFaltante(error)) {
    const retry = await supabaseAdmin
      .from('servicios')
      .insert(baseInsert)
      .select(SELECT_SERVICIOS_COLUMNS)
      .single();
    data = retry.data;
    error = retry.error;
  }

  if (error) {
    if (esErrorUnicidadPostgres(error)) {
      throw new ServiciosValidationError(409, 'Ya existe un servicio con ese nombre y variante.');
    }
    throw error;
  }

  return mapearFilaServicio(data, reglasMap);
}

export async function actualizarServicio(
  orgId: string,
  id: string,
  input: ServicioUpdateInput
): Promise<ServicioCatalogo> {
  const orgLimpia = validarOrgId(orgId);
  const idLimpio = validarServicioId(id);

  if (!esRegistro(input)) {
    throw new ServiciosValidationError(400, 'El cuerpo de actualización del servicio es inválido.');
  }

  const patch: ServicioUpdateInput = {};
  if (input.nombre !== undefined) patch.nombre = validarNombre(input.nombre);
  if (input.variante !== undefined) patch.variante = validarVariante(input.variante);
  if (input.categoria !== undefined) patch.categoria = validarCategoria(input.categoria);
  if (input.tipo_cobro !== undefined) patch.tipo_cobro = validarTipoCobro(input.tipo_cobro);
  if (input.precio !== undefined) patch.precio = validarPrecio(input.precio);
  if (input.minimo_kg !== undefined) patch.minimo_kg = validarMinimoKg(input.minimo_kg);
  if (input.icono !== undefined) patch.icono = validarIcono(input.icono);
  if (input.orden !== undefined) patch.orden = validarOrden(input.orden);
  if (input.activo !== undefined) patch.activo = validarActivo(input.activo);
  if (input.express_modo !== undefined) patch.express_modo = validarExpressModo(input.express_modo);
  if (input.express_cargo !== undefined) patch.express_cargo = validarExpressCargo(input.express_cargo);

  const reglasMap = await ServiciosExtrasService.cargarMapaReglasExpress(orgLimpia);

  const firstFetch = await supabaseAdmin
    .from('servicios')
    .select(SELECT_SERVICIOS_COLUMNS_EXTENDED)
    .eq('id', idLimpio)
    .eq('org_id', orgLimpia)
    .maybeSingle();

  let existenteRaw: unknown = firstFetch.data;
  let fetchError = firstFetch.error;
  let soportaColumnasExpress = true;
  if (fetchError && esErrorTablaOColumnaFaltante(fetchError)) {
    soportaColumnasExpress = false;
    const retryFetch = await supabaseAdmin
      .from('servicios')
      .select(SELECT_SERVICIOS_COLUMNS)
      .eq('id', idLimpio)
      .eq('org_id', orgLimpia)
      .maybeSingle();
    existenteRaw = retryFetch.data;
    fetchError = retryFetch.error;
  }

  if (fetchError) throw fetchError;
  if (!existenteRaw) {
    throw new ServiciosValidationError(404, 'Servicio no encontrado.');
  }

  const existente = mapearFilaServicio(existenteRaw, reglasMap);
  const tipoCobroResultante: TipoCobroServicio = patch.tipo_cobro ?? existente.tipo_cobro;
  const minimoKgResultante =
    tipoCobroResultante === 'kg'
      ? patch.minimo_kg !== undefined
        ? patch.minimo_kg
        : existente.minimo_kg
      : null;

  const expressModoResultante = patch.express_modo ?? existente.express_modo;
  const expressCargoResultante =
    expressModoResultante === 'personalizado'
      ? patch.express_cargo !== undefined
        ? (patch.express_cargo ?? 0)
        : (existente.express_cargo ?? 0)
      : null;

  const baseUpdate: Record<string, unknown> = {
    nombre: patch.nombre ?? existente.nombre,
    variante: patch.variante !== undefined ? patch.variante : existente.variante,
    categoria: patch.categoria ?? existente.categoria,
    tipo_cobro: tipoCobroResultante,
    precio: patch.precio ?? existente.precio,
    minimo_kg: minimoKgResultante,
    icono: patch.icono ?? existente.icono,
    orden: patch.orden ?? existente.orden,
    activo: patch.activo ?? existente.activo,
    updated_at: new Date().toISOString(),
  };

  const extendedUpdate: Record<string, unknown> = soportaColumnasExpress
    ? {
        ...baseUpdate,
        ...(patch.express_modo !== undefined || patch.express_cargo !== undefined
          ? {
              express_modo: expressModoResultante,
              express_cargo: expressCargoResultante,
            }
          : {}),
      }
    : baseUpdate;

  const firstUpdate = soportaColumnasExpress
    ? await supabaseAdmin
        .from('servicios')
        .update(extendedUpdate)
        .eq('id', idLimpio)
        .eq('org_id', orgLimpia)
        .select(SELECT_SERVICIOS_COLUMNS_EXTENDED)
        .maybeSingle()
    : await supabaseAdmin
        .from('servicios')
        .update(baseUpdate)
        .eq('id', idLimpio)
        .eq('org_id', orgLimpia)
        .select(SELECT_SERVICIOS_COLUMNS)
        .maybeSingle();

  let actualizadoRaw: unknown = firstUpdate.data;
  let updateError = firstUpdate.error;

  if (updateError && esErrorTablaOColumnaFaltante(updateError)) {
    const retryUpdate = await supabaseAdmin
      .from('servicios')
      .update(baseUpdate)
      .eq('id', idLimpio)
      .eq('org_id', orgLimpia)
      .select(SELECT_SERVICIOS_COLUMNS)
      .maybeSingle();
    actualizadoRaw = retryUpdate.data;
    updateError = retryUpdate.error;
  }

  if (updateError) {
    if (esErrorUnicidadPostgres(updateError)) {
      throw new ServiciosValidationError(409, 'Ya existe un servicio con ese nombre y variante.');
    }
    throw updateError;
  }

  if (!actualizadoRaw) {
    throw new ServiciosValidationError(404, 'Servicio no encontrado.');
  }

  return mapearFilaServicio(actualizadoRaw, reglasMap);
}

export async function eliminarServicio(
  orgId: string,
  id: string,
  soft = false
): Promise<{ ok: true }> {
  const orgLimpia = validarOrgId(orgId);
  const idLimpio = validarServicioId(id);

  if (soft) {
    const { data, error } = await supabaseAdmin
      .from('servicios')
      .update({ activo: false, updated_at: new Date().toISOString() })
      .eq('id', idLimpio)
      .eq('org_id', orgLimpia)
      .select('id');

    if (error) throw error;
    if (!Array.isArray(data) || data.length === 0) {
      throw new ServiciosValidationError(404, 'Servicio no encontrado.');
    }
    return { ok: true };
  }

  const { data, error } = await supabaseAdmin
    .from('servicios')
    .delete()
    .eq('id', idLimpio)
    .eq('org_id', orgLimpia)
    .select('id');

  if (error) throw error;
  if (!Array.isArray(data) || data.length === 0) {
    throw new ServiciosValidationError(404, 'Servicio no encontrado.');
  }
  return { ok: true };
}

export async function cargarCatalogoBase(orgId: string): Promise<SeedServiciosResult> {
  const orgLimpia = validarOrgId(orgId);

  // Se leen todos los servicios (activos e inactivos) para evitar colisiones con el indice unico.
  const { data: existentesRaw, error: fetchError } = await supabaseAdmin
    .from('servicios')
    .select(SELECT_SERVICIOS_COLUMNS)
    .eq('org_id', orgLimpia)
    .order('orden', { ascending: true })
    .order('nombre', { ascending: true });

  if (fetchError) throw fetchError;

  const existentes = Array.isArray(existentesRaw)
    ? existentesRaw.map((fila) => mapearFilaServicio(fila))
    : [];

  const clavesExistentes = new Set<string>();
  for (const servicio of existentes) {
    clavesExistentes.add(construirClaveUnica(servicio.nombre, servicio.variante));
  }

  const faltantes: Array<{
    org_id: string;
    nombre: string;
    variante: string | null;
    categoria: CategoriaServicio;
    tipo_cobro: TipoCobroServicio;
    precio: number;
    minimo_kg: number | null;
    icono: string;
    orden: number;
    activo: boolean;
  }> = [];

  for (const base of SERVICIOS_CATALOGO_BASE) {
    const nombre = base.nombre.trim();
    const variante =
      typeof base.variante === 'string' && base.variante.trim().length > 0
        ? base.variante.trim()
        : null;
    const clave = construirClaveUnica(nombre, variante);
    if (clavesExistentes.has(clave)) continue;

    clavesExistentes.add(clave);
    faltantes.push({
      org_id: orgLimpia,
      nombre,
      variante,
      categoria: base.categoria,
      tipo_cobro: base.tipo_cobro,
      precio: round2(base.precio),
      minimo_kg:
        base.tipo_cobro === 'kg' && typeof base.minimo_kg === 'number'
          ? round2(base.minimo_kg)
          : null,
      icono: base.icono ?? DEFAULT_ICONO,
      orden: base.orden ?? 0,
      activo: base.activo ?? true,
    });
  }

  if (faltantes.length === 0) {
    return {
      inserted: 0,
      skipped: SERVICIOS_CATALOGO_BASE.length,
      servicios: ordenarServicios(existentes),
    };
  }

  const { data: insertadosRaw, error: insertError } = await supabaseAdmin
    .from('servicios')
    .insert(faltantes)
    .select(SELECT_SERVICIOS_COLUMNS);

  if (insertError) {
    if (esErrorUnicidadPostgres(insertError)) {
      throw new ServiciosValidationError(
        409,
        'Conflicto de concurrencia al cargar el catálogo base; intente nuevamente.'
      );
    }
    throw insertError;
  }

  const insertados = Array.isArray(insertadosRaw)
    ? insertadosRaw.map((fila) => mapearFilaServicio(fila))
    : [];

  return {
    inserted: insertados.length,
    skipped: SERVICIOS_CATALOGO_BASE.length - faltantes.length,
    servicios: ordenarServicios([...existentes, ...insertados]),
  };
}

export class ServiciosService {
  static listarServicios(
    orgId: string,
    filters: ListarServiciosFilters = {}
  ): Promise<ServicioCatalogo[]> {
    return listarServicios(orgId, filters);
  }

  static crearServicio(
    orgId: string,
    input: ServicioCreateInput
  ): Promise<ServicioCatalogo> {
    return crearServicio(orgId, input);
  }

  static actualizarServicio(
    orgId: string,
    id: string,
    input: ServicioUpdateInput
  ): Promise<ServicioCatalogo> {
    return actualizarServicio(orgId, id, input);
  }

  static eliminarServicio(
    orgId: string,
    id: string,
    soft = false
  ): Promise<{ ok: true }> {
    return eliminarServicio(orgId, id, soft);
  }

  static cargarCatalogoBase(orgId: string): Promise<SeedServiciosResult> {
    return cargarCatalogoBase(orgId);
  }
}

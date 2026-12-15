export const CATEGORIAS_SERVICIO = ['por_kilo', 'cobijas', 'calzado', 'otros'] as const;
export const TIPOS_COBRO_SERVICIO = ['kg', 'pieza', 'par'] as const;
export const EXPRESS_MODOS_SERVICIO = ['heredar', 'personalizado', 'no_aplica'] as const;

export type CategoriaServicio = (typeof CATEGORIAS_SERVICIO)[number];
export type TipoCobroServicio = (typeof TIPOS_COBRO_SERVICIO)[number];
export type ExpressModoServicio = (typeof EXPRESS_MODOS_SERVICIO)[number];

export class ServiciosValidationError extends Error {
  readonly status: 400 | 404 | 409;

  constructor(status: 400 | 404 | 409, message: string) {
    super(message);
    this.name = 'ServiciosValidationError';
    this.status = status;
  }
}

export function esErrorTablaOColumnaFaltante(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || Array.isArray(error)) return false;
  const rec = error as Record<string, unknown>;
  const code = String(rec.code ?? '');
  const msg = String(rec.message ?? '').toLowerCase();
  return (
    code === '42P01' ||
    code === '42703' ||
    code === 'PGRST204' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('could not find the')
  );
}

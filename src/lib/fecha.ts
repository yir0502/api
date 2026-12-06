export const TZ_NEGOCIO = process.env.BUSINESS_TZ || 'America/Mexico_City';

const fmtISO = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ_NEGOCIO,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const fmtCorta = new Intl.DateTimeFormat('es-MX', {
  timeZone: TZ_NEGOCIO,
  day: '2-digit',
  month: '2-digit',
});

export const fechaISOLocal = (d: Date = new Date()): string => fmtISO.format(d); // 'YYYY-MM-DD'
export const fechaCortaLocal = (d: Date = new Date()): string => fmtCorta.format(d); // 'DD/MM'

/**
 * Resta `dias` días calendario a una fecha YYYY-MM-DD sin desfases de zona horaria.
 */
export const restarDiasISO = (fechaISO: string, dias: number): string => {
  const [anio, mes, dia] = fechaISO.split('-').map(Number);
  const dt = new Date(Date.UTC(anio, mes - 1, dia - dias));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

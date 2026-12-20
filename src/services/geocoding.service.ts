import { supabaseAdmin } from '../lib/supabase';
import { esErrorTablaOColumnaFaltante } from './servicios-extras.service';

export type GeocodingFuente = 'coordenadas' | 'nominatim' | 'photon';

export interface GeocodingResult {
  encontrado: boolean;
  lat?: number;
  lng?: number;
  etiqueta?: string;
  aproximado?: boolean;
  fuente?: GeocodingFuente;
}

interface CacheEntry {
  expiresAt: number;
  result: GeocodingResult;
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const BASE_CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 500;
const FETCH_TIMEOUT_MS = 5000;
const USER_AGENT = 'NanoCleanApp/1.0 (+https://nano-clean-app.vercel.app)';
const VIEWBOX_DELTA = 0.35;

const geocodingCache = new Map<string, CacheEntry>();
const ubicacionBaseCache = new Map<string, { expiresAt: number; coords: { lat: number; lng: number } | null }>();

function redondearCoord(val: number): number {
  const n = Math.round(val * 1e6) / 1e6;
  return n === 0 ? 0 : n;
}

function coordsValidas(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function extraerCoordenadasDirectas(texto: string): { lat: number; lng: number } | null {
  let limpio = texto.trim();
  try {
    limpio = decodeURIComponent(limpio);
  } catch {
    // Conservar cadena original si hay secuencias % inválidas
  }

  const patrones = [
    /!3d(-?\d{1,3}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/,
    /[?&](?:q|query|ll|destination)=(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/i,
    /@(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/,
    /^geo:(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/i,
    /^\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/,
  ];

  for (const re of patrones) {
    const match = limpio.match(re);
    if (!match) continue;
    const lat = Number(match[1]);
    const lng = Number(match[2]);
    if (coordsValidas(lat, lng)) {
      return { lat: redondearCoord(lat), lng: redondearCoord(lng) };
    }
  }
  return null;
}

function guardarEnCache(key: string, result: GeocodingResult): void {
  if (geocodingCache.size >= CACHE_MAX_ENTRIES) {
    const firstKey = geocodingCache.keys().next().value;
    if (firstKey !== undefined) {
      geocodingCache.delete(firstKey);
    }
  }
  geocodingCache.set(key, {
    expiresAt: Date.now() + CACHE_TTL_MS,
    result,
  });
}

async function fetchJsonConTimeout<T>(url: string, headers: Record<string, string> = {}): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function obtenerCentroideOrg(orgId: string): Promise<{ lat: number; lng: number } | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from('clientes')
      .select('latitud, longitud')
      .eq('org_id', orgId)
      .not('latitud', 'is', null)
      .not('longitud', 'is', null)
      .limit(50);

    if (error) {
      if (esErrorTablaOColumnaFaltante(error)) return null;
      return null;
    }
    const validos = (data || []).filter((row: any) => {
      const lat = Number(row?.latitud);
      const lng = Number(row?.longitud);
      return coordsValidas(lat, lng);
    });
    if (validos.length === 0) return null;

    const sumLat = validos.reduce((acc: number, row: any) => acc + Number(row.latitud), 0);
    const sumLng = validos.reduce((acc: number, row: any) => acc + Number(row.longitud), 0);
    return {
      lat: redondearCoord(sumLat / validos.length),
      lng: redondearCoord(sumLng / validos.length),
    };
  } catch {
    return null;
  }
}

export class GeocodingService {
  static limpiarCache(): void {
    geocodingCache.clear();
    ubicacionBaseCache.clear();
  }

  static async obtenerUbicacionBase(orgId: string): Promise<{ lat: number; lng: number } | null> {
    const cached = ubicacionBaseCache.get(orgId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.coords;
    }
    const coords = await obtenerCentroideOrg(orgId);
    if (coords) {
      ubicacionBaseCache.set(orgId, {
        expiresAt: Date.now() + BASE_CACHE_TTL_MS,
        coords,
      });
    }
    return coords;
  }

  static async geocodificarDireccion(orgId: string, direccionRaw: string): Promise<GeocodingResult> {
    const limpia = String(direccionRaw ?? '').trim().slice(0, 240);
    if (limpia.length < 3) {
      return { encontrado: false };
    }

    const directas = extraerCoordenadasDirectas(limpia);
    if (directas) {
      return {
        encontrado: true,
        lat: directas.lat,
        lng: directas.lng,
        etiqueta: `${directas.lat}, ${directas.lng}`,
        aproximado: false,
        fuente: 'coordenadas',
      };
    }

    const cacheKey = `${orgId}:${limpia.toLowerCase()}`;
    const cached = geocodingCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }

    const centroide = await obtenerCentroideOrg(orgId);

    // 1. OpenStreetMap Nominatim (gratuito, sin API key)
    const nomParams = new URLSearchParams({
      format: 'jsonv2',
      limit: '3',
      countrycodes: 'mx',
      addressdetails: '0',
      q: limpia,
    });
    if (centroide) {
      const left = Math.max(-180, centroide.lng - VIEWBOX_DELTA).toFixed(4);
      const top = Math.min(90, centroide.lat + VIEWBOX_DELTA).toFixed(4);
      const right = Math.min(180, centroide.lng + VIEWBOX_DELTA).toFixed(4);
      const bottom = Math.max(-90, centroide.lat - VIEWBOX_DELTA).toFixed(4);
      nomParams.set('viewbox', `${left},${top},${right},${bottom}`);
      nomParams.set('bounded', '0');
    }

    const nomData = await fetchJsonConTimeout<Array<{ lat?: string; lon?: string; display_name?: string }>>(
      `https://nominatim.openstreetmap.org/search?${nomParams.toString()}`,
      {
        'User-Agent': USER_AGENT,
        'Accept-Language': 'es-MX,es;q=0.9',
      }
    );

    if (Array.isArray(nomData) && nomData.length > 0) {
      const primero = nomData[0];
      const lat = Number(primero?.lat);
      const lng = Number(primero?.lon);
      if (coordsValidas(lat, lng)) {
        const res: GeocodingResult = {
          encontrado: true,
          lat: redondearCoord(lat),
          lng: redondearCoord(lng),
          etiqueta: typeof primero?.display_name === 'string' ? primero.display_name : limpia,
          aproximado: true,
          fuente: 'nominatim',
        };
        guardarEnCache(cacheKey, res);
        return res;
      }
    }

    // 2. Fallback gratuito: Photon (Komoot)
    const photonParams = new URLSearchParams({
      q: limpia,
      limit: '3',
      lang: 'es',
    });
    if (centroide) {
      photonParams.set('lat', String(centroide.lat));
      photonParams.set('lon', String(centroide.lng));
    }

    const photonData = await fetchJsonConTimeout<{
      features?: Array<{
        geometry?: { coordinates?: [number, number] };
        properties?: {
          countrycode?: string;
          name?: string;
          street?: string;
          housenumber?: string;
          city?: string;
          state?: string;
        };
      }>;
    }>(`https://photon.komoot.io/api/?${photonParams.toString()}`, {
      'User-Agent': USER_AGENT,
    });

    const features = Array.isArray(photonData?.features) ? photonData.features : [];
    const preferida =
      features.find((f) => String(f?.properties?.countrycode || '').toUpperCase() === 'MX') ??
      features[0];

    if (preferida?.geometry?.coordinates && preferida.geometry.coordinates.length >= 2) {
      const lng = Number(preferida.geometry.coordinates[0]);
      const lat = Number(preferida.geometry.coordinates[1]);
      if (coordsValidas(lat, lng)) {
        const p = preferida.properties || {};
        const etiqueta = [
          [p.street, p.housenumber].filter(Boolean).join(' ') || p.name,
          p.city,
          p.state,
        ]
          .filter(Boolean)
          .join(', ') || limpia;

        const res: GeocodingResult = {
          encontrado: true,
          lat: redondearCoord(lat),
          lng: redondearCoord(lng),
          etiqueta,
          aproximado: true,
          fuente: 'photon',
        };
        guardarEnCache(cacheKey, res);
        return res;
      }
    }

    const notFound: GeocodingResult = { encontrado: false };
    guardarEnCache(cacheKey, notFound);
    return notFound;
  }
}

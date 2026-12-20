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

export interface DireccionSugerencia {
  titulo: string;
  subtitulo: string;
  direccion_completa: string;
  lat: number;
  lng: number;
  fuente: 'photon' | 'nominatim';
}

export interface ReverseGeocodingResult {
  encontrado: boolean;
  direccion?: string;
  fuente?: 'nominatim' | 'photon';
}

export interface DistanciaMotoResult {
  distancia_km: number;
  distancia_metros: number;
  tiempo_moto_min: number;
  tipo: 'ruta' | 'estimada';
}

interface CacheEntry {
  expiresAt: number;
  result: GeocodingResult;
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const SUGERENCIAS_CACHE_TTL_MS = 30 * 60 * 1000;
const BASE_CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 500;
const FETCH_TIMEOUT_MS = 5000;
const OSRM_TIMEOUT_MS = 4000;
const USER_AGENT = 'NanoCleanApp/1.0 (+https://nano-clean-app.vercel.app)';
const VIEWBOX_DELTA = 0.35;
const MOTO_FACTOR_URBANO = 1.32;
const MOTO_VELOCIDAD_KMH = 26;
const OSRM_MOTO_AJUSTE = 0.88;

const geocodingCache = new Map<string, CacheEntry>();
const sugerenciasCache = new Map<string, { expiresAt: number; result: DireccionSugerencia[] }>();
const reverseCache = new Map<string, { expiresAt: number; result: ReverseGeocodingResult }>();
const distanciaCache = new Map<string, { expiresAt: number; result: DistanciaMotoResult }>();
const ubicacionBaseCache = new Map<string, { expiresAt: number; coords: { lat: number; lng: number } | null }>();

function guardarEnMapaCache<V>(map: Map<string, { expiresAt: number; result: V }>, key: string, result: V, ttlMs: number): void {
  if (map.size >= CACHE_MAX_ENTRIES) {
    const firstKey = map.keys().next().value;
    if (firstKey !== undefined) map.delete(firstKey);
  }
  map.set(key, { expiresAt: Date.now() + ttlMs, result });
}

function haversineKm(oLat: number, oLng: number, dLat: number, dLng: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLatR = toRad(dLat - oLat);
  const dLngR = toRad(dLng - oLng);
  const a =
    Math.sin(dLatR / 2) ** 2 +
    Math.cos(toRad(oLat)) * Math.cos(toRad(dLat)) * Math.sin(dLngR / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function estimarDistanciaMotoLocal(oLat: number, oLng: number, dLat: number, dLng: number): DistanciaMotoResult {
  const rectaKm = haversineKm(oLat, oLng, dLat, dLng);
  const distanciaKm = Math.round(rectaKm * MOTO_FACTOR_URBANO * 100) / 100;
  const distanciaMetros = Math.round(distanciaKm * 1000);
  const tiempoMotoMin = distanciaMetros < 80 ? 1 : Math.max(2, Math.round((distanciaKm / MOTO_VELOCIDAD_KMH) * 60));
  return {
    distancia_km: distanciaKm,
    distancia_metros: distanciaMetros,
    tiempo_moto_min: tiempoMotoMin,
    tipo: 'estimada',
  };
}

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

async function fetchJsonConTimeout<T>(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = FETCH_TIMEOUT_MS
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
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

async function obtenerCentroideTabla(
  tabla: 'sucursales' | 'clientes',
  orgId: string
): Promise<{ lat: number; lng: number } | null> {
  try {
    let query = supabaseAdmin
      .from(tabla)
      .select('latitud, longitud')
      .eq('org_id', orgId);

    if (tabla === 'sucursales') {
      query = query.eq('activo', true);
    }

    const { data, error } = await query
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

    if (tabla === 'sucursales') {
      return {
        lat: redondearCoord(Number(validos[0].latitud)),
        lng: redondearCoord(Number(validos[0].longitud)),
      };
    }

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

async function obtenerCentroideOrg(orgId: string): Promise<{ lat: number; lng: number } | null> {
  const sucCoords = await obtenerCentroideTabla('sucursales', orgId);
  if (sucCoords) return sucCoords;
  return obtenerCentroideTabla('clientes', orgId);
}

export class GeocodingService {
  static limpiarCache(): void {
    geocodingCache.clear();
    sugerenciasCache.clear();
    reverseCache.clear();
    distanciaCache.clear();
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

  static async sugerirDirecciones(
    orgId: string,
    qRaw: string,
    bias?: { lat?: number; lng?: number }
  ): Promise<DireccionSugerencia[]> {
    const limpia = String(qRaw ?? '').trim().slice(0, 160);
    if (limpia.length < 3) return [];

    const hasBias =
      bias !== undefined &&
      typeof bias.lat === 'number' &&
      typeof bias.lng === 'number' &&
      coordsValidas(bias.lat, bias.lng);
    const centroide = hasBias
      ? { lat: redondearCoord(bias!.lat!), lng: redondearCoord(bias!.lng!) }
      : await this.obtenerUbicacionBase(orgId);

    const cacheKey = `${orgId}:${centroide ? `${centroide.lat.toFixed(2)},${centroide.lng.toFixed(2)}` : 'mx'}:${limpia.toLowerCase()}`;
    const cached = sugerenciasCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }

    const resultados: DireccionSugerencia[] = [];
    const vistos = new Set<string>();
    const agregar = (item: DireccionSugerencia) => {
      const k = `${item.direccion_completa.toLowerCase()}|${item.lat.toFixed(4)},${item.lng.toFixed(4)}`;
      if (vistos.has(k)) return;
      vistos.add(k);
      resultados.push(item);
    };

    // 1. Photon (Komoot) optimizado para autocompletado
    const photonParams = new URLSearchParams({
      q: limpia,
      limit: '6',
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
          district?: string;
          locality?: string;
          city?: string;
          county?: string;
          state?: string;
        };
      }>;
    }>(`https://photon.komoot.io/api/?${photonParams.toString()}`, { 'User-Agent': USER_AGENT });

    const features = Array.isArray(photonData?.features) ? photonData.features : [];
    const featuresMx = features.filter((f) => String(f?.properties?.countrycode || '').toUpperCase() === 'MX');
    const listaPhoton = featuresMx.length > 0 ? featuresMx : features;

    for (const f of listaPhoton) {
      const coords = f?.geometry?.coordinates;
      if (!coords || coords.length < 2) continue;
      const lng = Number(coords[0]);
      const lat = Number(coords[1]);
      if (!coordsValidas(lat, lng)) continue;

      const p = f.properties || {};
      const calle = [p.street, p.housenumber].filter(Boolean).join(' ').trim();
      const titulo = calle || p.name || limpia;
      const subParts = [p.district || p.locality, p.city || p.county, p.state].filter(Boolean);
      const subtitulo = Array.from(new Set(subParts)).join(', ');
      const direccionCompleta = [titulo, subtitulo].filter(Boolean).join(', ');
      agregar({
        titulo,
        subtitulo,
        direccion_completa: direccionCompleta.slice(0, 240),
        lat: redondearCoord(lat),
        lng: redondearCoord(lng),
        fuente: 'photon',
      });
    }

    // 2. Fallback: Nominatim si Photon no devolvio opciones
    if (resultados.length === 0) {
      const nomParams = new URLSearchParams({
        format: 'jsonv2',
        limit: '5',
        countrycodes: 'mx',
        addressdetails: '1',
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

      const nomData = await fetchJsonConTimeout<
        Array<{
          lat?: string;
          lon?: string;
          display_name?: string;
          address?: Record<string, string | undefined>;
        }>
      >(`https://nominatim.openstreetmap.org/search?${nomParams.toString()}`, {
        'User-Agent': USER_AGENT,
        'Accept-Language': 'es-MX,es;q=0.9',
      });

      for (const item of Array.isArray(nomData) ? nomData : []) {
        const lat = Number(item?.lat);
        const lng = Number(item?.lon);
        if (!coordsValidas(lat, lng)) continue;
        const addr = item.address || {};
        const calle = [addr.road || addr.pedestrian, addr.house_number].filter(Boolean).join(' ').trim();
        const titulo = calle || addr.neighbourhood || addr.suburb || (item.display_name || limpia).split(',')[0].trim();
        const subParts = [
          addr.neighbourhood || addr.suburb,
          addr.city || addr.town || addr.village || addr.municipality || addr.county,
          addr.state,
        ].filter((v): v is string => Boolean(v && v !== titulo));
        const subtitulo = Array.from(new Set(subParts)).join(', ');
        const direccionCompleta = ([titulo, subtitulo].filter(Boolean).join(', ') || item.display_name || limpia).slice(0, 240);
        agregar({
          titulo,
          subtitulo,
          direccion_completa: direccionCompleta,
          lat: redondearCoord(lat),
          lng: redondearCoord(lng),
          fuente: 'nominatim',
        });
      }
    }

    const finalRes = resultados.slice(0, 5);
    guardarEnMapaCache(sugerenciasCache, cacheKey, finalRes, SUGERENCIAS_CACHE_TTL_MS);
    return finalRes;
  }

  static async obtenerDireccionPorCoordenadas(latRaw: number, lngRaw: number): Promise<ReverseGeocodingResult> {
    if (!coordsValidas(latRaw, lngRaw)) return { encontrado: false };
    const lat = redondearCoord(latRaw);
    const lng = redondearCoord(lngRaw);
    const cacheKey = `${lat.toFixed(5)},${lng.toFixed(5)}`;
    const cached = reverseCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }

    // 1. Nominatim reverse geocoding
    const nomData = await fetchJsonConTimeout<{
      display_name?: string;
      address?: Record<string, string | undefined>;
    }>(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1`,
      {
        'User-Agent': USER_AGENT,
        'Accept-Language': 'es-MX,es;q=0.9',
      }
    );

    if (nomData) {
      const addr = nomData.address || {};
      const calle = [addr.road || addr.pedestrian || addr.residential, addr.house_number].filter(Boolean).join(' ').trim();
      const colonia = addr.neighbourhood || addr.suburb || addr.quarter || '';
      const ciudad = addr.city || addr.town || addr.village || addr.municipality || '';
      const estado = addr.state || '';
      const partes = Array.from(new Set([calle, colonia, ciudad, estado].filter(Boolean)));
      const dir = (partes.length > 0 ? partes.join(', ') : (nomData.display_name || '')).trim().slice(0, 240);
      if (dir) {
        const res: ReverseGeocodingResult = { encontrado: true, direccion: dir, fuente: 'nominatim' };
        guardarEnMapaCache(reverseCache, cacheKey, res, CACHE_TTL_MS);
        return res;
      }
    }

    // 2. Fallback: Photon reverse geocoding
    const photonData = await fetchJsonConTimeout<{
      features?: Array<{
        properties?: {
          name?: string;
          street?: string;
          housenumber?: string;
          district?: string;
          city?: string;
          state?: string;
        };
      }>;
    }>(`https://photon.komoot.io/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&lang=es`, {
      'User-Agent': USER_AGENT,
    });

    const p = photonData?.features?.[0]?.properties;
    if (p) {
      const calle = [p.street, p.housenumber].filter(Boolean).join(' ').trim() || p.name || '';
      const partes = Array.from(new Set([calle, p.district, p.city, p.state].filter(Boolean)));
      const dir = partes.join(', ').trim().slice(0, 240);
      if (dir) {
        const res: ReverseGeocodingResult = { encontrado: true, direccion: dir, fuente: 'photon' };
        guardarEnMapaCache(reverseCache, cacheKey, res, CACHE_TTL_MS);
        return res;
      }
    }

    const notFound: ReverseGeocodingResult = { encontrado: false };
    guardarEnMapaCache(reverseCache, cacheKey, notFound, SUGERENCIAS_CACHE_TTL_MS);
    return notFound;
  }

  static async calcularDistanciaMoto(
    origen: { lat: number; lng: number },
    destino: { lat: number; lng: number }
  ): Promise<DistanciaMotoResult> {
    const oLat = redondearCoord(origen.lat);
    const oLng = redondearCoord(origen.lng);
    const dLat = redondearCoord(destino.lat);
    const dLng = redondearCoord(destino.lng);
    const cacheKey = `${oLat.toFixed(4)},${oLng.toFixed(4)}->${dLat.toFixed(4)},${dLng.toFixed(4)}`;
    const cached = distanciaCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }

    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${oLng},${oLat};${dLng},${dLat}?overview=false`;
    const osrm = await fetchJsonConTimeout<{
      code?: string;
      routes?: Array<{ distance?: number; duration?: number }>;
    }>(osrmUrl, { 'User-Agent': USER_AGENT }, OSRM_TIMEOUT_MS);

    const route = osrm?.code === 'Ok' ? osrm.routes?.[0] : undefined;
    if (route && typeof route.distance === 'number' && typeof route.duration === 'number' && route.distance >= 0) {
      const distMetros = Math.round(route.distance);
      const distKm = Math.round((route.distance / 1000) * 100) / 100;
      const tiempoMin = distMetros < 80 ? 1 : Math.max(2, Math.round((route.duration * OSRM_MOTO_AJUSTE) / 60));
      const res: DistanciaMotoResult = {
        distancia_km: distKm,
        distancia_metros: distMetros,
        tiempo_moto_min: tiempoMin,
        tipo: 'ruta',
      };
      guardarEnMapaCache(distanciaCache, cacheKey, res, CACHE_TTL_MS);
      return res;
    }

    const estimada = estimarDistanciaMotoLocal(oLat, oLng, dLat, dLng);
    guardarEnMapaCache(distanciaCache, cacheKey, estimada, SUGERENCIAS_CACHE_TTL_MS);
    return estimada;
  }
}

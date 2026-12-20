import { Router } from 'express';
import { requireAuth, AuthedRequest } from '../lib/auth';
import { requireMembership } from '../lib/guard';
import { validateRequest } from '../lib/validate';
import { ClienteSchema, ClienteUpdateSchema } from '../lib/schemas';
import { asyncHandler } from '../lib/error';
import { ClientesService } from '../services/clientes.service';
import { GeocodingService } from '../services/geocoding.service';
import { supabaseAdmin } from '../lib/supabase';
import { esErrorTablaOColumnaFaltante } from '../services/servicios-extras.service';

const r = Router();

r.use(requireAuth, requireMembership);

// --- 1. LISTAR CLIENTES (Con Filtros y Paginación) ---
r.get('/', asyncHandler(async (req: AuthedRequest, res: any) => {
  const org_id = req.org_id!;
  const result = await ClientesService.listarClientes(org_id, req.query);
  res.json(result);
}));

// --- 2. ESTADÍSTICAS GLOBALES ---
r.get('/stats', asyncHandler(async (req: AuthedRequest, res: any) => {
  const org_id = req.org_id!;
  const stats = await ClientesService.obtenerEstadisticas(org_id);
  res.json(stats);
}));

// --- 2.3. UBICACIÓN BASE DE LA ORGANIZACIÓN (centroide de clientes con GPS) ---
r.get('/ubicacion-base', asyncHandler(async (req: AuthedRequest, res: any) => {
  const org_id = req.org_id!;
  const coords = await GeocodingService.obtenerUbicacionBase(org_id);
  if (!coords) {
    return res.json({ encontrado: false });
  }
  res.json({ encontrado: true, lat: coords.lat, lng: coords.lng });
}));

// --- 2.3.1. SUGERENCIAS DE DIRECCIONES (Autocompletado gratuito Photon / Nominatim) ---
r.get('/sugerir-direcciones', asyncHandler(async (req: AuthedRequest, res: any) => {
  const org_id = req.org_id!;
  const q = String(req.query.q ?? '').trim();
  if (q.length < 3) {
    return res.json({ sugerencias: [] });
  }
  const latRaw = req.query.lat;
  const lngRaw = req.query.lng;
  const latNum = latRaw !== undefined && latRaw !== '' ? Number(latRaw) : NaN;
  const lngNum = lngRaw !== undefined && lngRaw !== '' ? Number(lngRaw) : NaN;
  const bias =
    Number.isFinite(latNum) && Number.isFinite(lngNum) && latNum >= -90 && latNum <= 90 && lngNum >= -180 && lngNum <= 180
      ? { lat: latNum, lng: lngNum }
      : undefined;

  const sugerencias = await GeocodingService.sugerirDirecciones(org_id, q, bias);
  res.json({ sugerencias });
}));

// --- 2.3.2. DIRECCIÓN POR GPS (Reverse geocoding gratuito Nominatim / Photon) ---
r.get('/direccion-por-gps', asyncHandler(async (req: AuthedRequest, res: any) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return res.status(400).json({ error: 'Las coordenadas GPS son inválidas.' });
  }
  const result = await GeocodingService.obtenerDireccionPorCoordenadas(lat, lng);
  res.json(result);
}));

// --- 2.3.3. DISTANCIA Y TIEMPO ESTIMADO EN MOTO (OSRM + fallback Haversine) ---
r.get('/distancia-moto', asyncHandler(async (req: AuthedRequest, res: any) => {
  const org_id = req.org_id!;
  const destinoLat = Number(req.query.destino_lat);
  const destinoLng = Number(req.query.destino_lng);
  if (
    !Number.isFinite(destinoLat) ||
    !Number.isFinite(destinoLng) ||
    destinoLat < -90 ||
    destinoLat > 90 ||
    destinoLng < -180 ||
    destinoLng > 180
  ) {
    return res.status(400).json({ error: 'Las coordenadas de destino son inválidas.' });
  }

  let origenLat = req.query.origen_lat !== undefined && req.query.origen_lat !== '' ? Number(req.query.origen_lat) : NaN;
  let origenLng = req.query.origen_lng !== undefined && req.query.origen_lng !== '' ? Number(req.query.origen_lng) : NaN;
  let origenNombre: string | null = null;

  const sucursalId = typeof req.query.sucursal_id === 'string' ? req.query.sucursal_id.trim() : '';
  if ((!Number.isFinite(origenLat) || !Number.isFinite(origenLng)) && sucursalId) {
    const { data, error } = await supabaseAdmin
      .from('sucursales')
      .select('nombre, latitud, longitud')
      .eq('id', sucursalId)
      .eq('org_id', org_id)
      .maybeSingle();

    if (error && !esErrorTablaOColumnaFaltante(error)) throw error;
    if (data && data.latitud != null && data.longitud != null) {
      origenLat = Number(data.latitud);
      origenLng = Number(data.longitud);
      origenNombre = data.nombre || null;
    }
  }

  if (
    !Number.isFinite(origenLat) ||
    !Number.isFinite(origenLng) ||
    origenLat < -90 ||
    origenLat > 90 ||
    origenLng < -180 ||
    origenLng > 180
  ) {
    return res.status(400).json({ error: 'Faltan coordenadas de origen válidas.' });
  }

  const result = await GeocodingService.calcularDistanciaMoto(
    { lat: origenLat, lng: origenLng },
    { lat: destinoLat, lng: destinoLng }
  );
  res.json({ ...result, ...(origenNombre ? { origen_nombre: origenNombre } : {}) });
}));

// --- 2.4. GEOCODIFICACIÓN GRATUITA (Nominatim / Photon) ---
r.get('/geocodificar', asyncHandler(async (req: AuthedRequest, res: any) => {
  const org_id = req.org_id!;
  const q = String(req.query.q ?? '').trim();
  if (!q || q.length < 3) {
    return res.status(400).json({ error: 'Ingresa una dirección de al menos 3 caracteres.' });
  }
  const result = await GeocodingService.geocodificarDireccion(org_id, q);
  res.json(result);
}));

// --- 2.5. HISTORIAL COMPLETO DEL CLIENTE ---
r.get('/:id/historial', asyncHandler(async (req: AuthedRequest, res: any) => {
  const org_id = req.org_id!;
  const { id } = req.params;
  const data = await ClientesService.obtenerHistorialCliente(id, org_id);
  res.json(data);
}));

// --- 2.6. OBTENER CLIENTE POR ID ---
r.get('/:id', asyncHandler(async (req: AuthedRequest, res: any) => {
  const org_id = req.org_id!;
  const { id } = req.params;
  const data = await ClientesService.obtenerCliente(id, org_id);
  res.json(data);
}));

// --- 3. CREAR CLIENTE ---
r.post('/', validateRequest(ClienteSchema), asyncHandler(async (req: AuthedRequest, res: any) => {
  const org_id = req.org_id!;
  if (!org_id) return res.status(401).json({ error: 'La organización es obligatoria' });
  if (!req.body?.nombre) return res.status(400).json({ error: 'El nombre es obligatorio' });

  const data = await ClientesService.crearCliente(org_id, req.body);
  res.status(201).json(data);
}));

// --- 4. ACTUALIZAR CLIENTE ---
r.put('/:id', validateRequest(ClienteUpdateSchema), asyncHandler(async (req: AuthedRequest, res: any) => {
  const org_id = req.org_id!;
  const { id } = req.params;
  const data = await ClientesService.actualizarCliente(id, org_id, req.body);
  res.json(data);
}));

// --- 5. ELIMINAR CLIENTE ---
r.delete('/:id', asyncHandler(async (req: AuthedRequest, res: any) => {
  const org_id = req.org_id!;
  const { id } = req.params;
  await ClientesService.eliminarCliente(id, org_id);
  res.json({ ok: true });
}));

export default r;

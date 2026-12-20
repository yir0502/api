import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';

process.env.SUPABASE_URL = 'http://127.0.0.1:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-service-role-key';
process.env.SUPABASE_ANON_KEY = 'dummy-anon-key';

const supabaseMod = await import('../dist/lib/supabase.js');
const clientesSvcMod = await import('../dist/services/clientes.service.js');
const pedidosSvcMod = await import('../dist/services/pedidos.service.js');
const geocodingSvcMod = await import('../dist/services/geocoding.service.js');
const rastreoRouteMod = await import('../dist/routes/rastreo.js');
const errorMod = await import('../dist/lib/error.js');

const supabaseAdmin = supabaseMod.supabaseAdmin ?? supabaseMod.default.supabaseAdmin;
const ClientesService = clientesSvcMod.ClientesService ?? clientesSvcMod.default.ClientesService;
const PedidosService = pedidosSvcMod.PedidosService ?? pedidosSvcMod.default.PedidosService;
const GeocodingService = geocodingSvcMod.GeocodingService ?? geocodingSvcMod.default.GeocodingService;
const rastreoRouter = rastreoRouteMod.default?.default ?? rastreoRouteMod.default;
const globalErrorHandler = errorMod.globalErrorHandler ?? errorMod.default.globalErrorHandler;

const ORG_A = 'aaaa0000-0000-4000-8000-000000000001';
const EXTRA_DOM_ID = '11111111-1111-4111-8111-111111111111';

const db = {
  clientes: [],
  pedidos: [],
  evidencias: [],
  servicios_extras: [],
  sucursales: [],
};

let simulateMissingGeoColumns = false;
const clone = (v) => (v === undefined ? undefined : structuredClone(v));

function getTable(name) {
  if (name === 'clientes') return db.clientes;
  if (name === 'pedidos') return db.pedidos;
  if (name === 'pedido_evidencias') return db.evidencias;
  if (name === 'servicios_extras') return db.servicios_extras;
  if (name === 'sucursales') return db.sucursales;
  return [];
}

function createBuilder(tableName) {
  const s = {
    table: tableName,
    op: 'select',
    selectStr: '*',
    eqs: [],
    neqs: [],
    notNulls: [],
    ins: [],
    ilikes: [],
    rangeArgs: null,
    lim: null,
    payload: null,
  };

  function enrichPedido(row) {
    if (s.table !== 'pedidos') return row;
    const cli = db.clientes.find((c) => c.id === row.cliente_id) ?? row.clientes ?? null;
    const suc = db.sucursales.find((x) => x.id === row.sucursal_id) ?? row.sucursales ?? null;
    return { ...clone(row), clientes: cli ? clone(cli) : null, sucursales: suc ? clone(suc) : null };
  }

  function hasMissingGeoError(strOrPayload) {
    if (!simulateMissingGeoColumns) return false;
    const text = typeof strOrPayload === 'string' ? strOrPayload : JSON.stringify(strOrPayload || {});
    return /latitud|longitud|ubicacion_actualizada_at|entrega_lat|entrega_lng/.test(text);
  }

  function run(mode) {
    const src = getTable(s.table);
    const matches = (row) =>
      s.eqs.every((f) => String(row[f.col] ?? '').toLowerCase() === String(f.val ?? '').toLowerCase()) &&
      s.neqs.every((f) => String(row[f.col] ?? '').toLowerCase() !== String(f.val ?? '').toLowerCase()) &&
      s.notNulls.every((col) => row[col] !== null && row[col] !== undefined) &&
      s.ins.every((f) => f.vals.includes(row[f.col])) &&
      s.ilikes.every((f) => String(row[f.col] ?? '').toLowerCase() === String(f.val ?? '').toLowerCase());

    if (s.op === 'insert') {
      if (hasMissingGeoError(s.payload)) {
        return { data: null, error: { code: '42703', message: 'column does not exist: latitud' } };
      }
      const items = Array.isArray(s.payload) ? s.payload : [s.payload];
      const now = new Date().toISOString();
      const created = items.map((it) => ({
        id: it.id ?? crypto.randomUUID(),
        created_at: now,
        updated_at: now,
        ...clone(it),
      }));
      src.push(...created);
      if (mode === 'single') return { data: clone(created[0]), error: null };
      if (mode === 'maybeSingle') return { data: clone(created[0] ?? null), error: null };
      return { data: clone(created), error: null };
    }

    if (s.op === 'update') {
      if (hasMissingGeoError(s.payload)) {
        return { data: null, error: { code: '42703', message: 'column does not exist: entrega_lat' } };
      }
      const updated = [];
      for (let i = 0; i < src.length; i += 1) {
        if (matches(src[i])) {
          src[i] = { ...src[i], ...clone(s.payload) };
          updated.push(clone(src[i]));
        }
      }
      if (mode === 'single') {
        return updated[0] ? { data: updated[0], error: null } : { data: null, error: { code: 'PGRST116' } };
      }
      if (mode === 'maybeSingle') return { data: updated[0] ?? null, error: null };
      return { data: updated, error: null };
    }

    if (hasMissingGeoError(s.selectStr)) {
      return { data: null, error: { code: '42703', message: 'column clientes.latitud does not exist' } };
    }

    let rows = src.filter(matches).map((r) => (s.table === 'pedidos' ? enrichPedido(r) : clone(r)));
    if (s.rangeArgs) {
      rows = rows.slice(s.rangeArgs[0], s.rangeArgs[1] + 1);
    } else if (s.lim !== null) {
      rows = rows.slice(0, s.lim);
    }
    if (mode === 'single') {
      return rows[0] ? { data: rows[0], error: null } : { data: null, error: { code: 'PGRST116' } };
    }
    if (mode === 'maybeSingle') return { data: rows[0] ?? null, error: null };
    return { data: rows, count: rows.length, error: null };
  }

  const b = {
    select(str = '*') { s.selectStr = str; return b; },
    eq(col, val) { s.eqs.push({ col, val }); return b; },
    neq(col, val) { s.neqs.push({ col, val }); return b; },
    not(col, op, val) { if (op === 'is' && val === null) s.notNulls.push(col); return b; },
    in(col, vals) { s.ins.push({ col, vals }); return b; },
    ilike(col, val) { s.ilikes.push({ col, val }); return b; },
    or() { return b; },
    order() { return b; },
    range(from, to) { s.rangeArgs = [from, to]; return b; },
    limit(n) { s.lim = n; return b; },
    insert(p) { s.op = 'insert'; s.payload = p; return b; },
    update(p) { s.op = 'update'; s.payload = p; return b; },
    single() { return Promise.resolve(run('single')); },
    maybeSingle() { return Promise.resolve(run('maybeSingle')); },
    then(onFulfilled, onRejected) { return Promise.resolve(run('many')).then(onFulfilled, onRejected); },
  };
  return b;
}

function requestJson(server, method, urlPath, { body } = {}) {
  const addr = server.address();
  const raw = body !== undefined ? JSON.stringify(body) : null;
  const headers = raw
    ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(raw) }
    : {};
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port: addr.port, path: urlPath, method, headers },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const txt = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode ?? 0, body: txt ? JSON.parse(txt) : null });
        });
      }
    );
    req.on('error', reject);
    if (raw) req.write(raw);
    req.end();
  });
}

describe('Ubicación GPS en Clientes, Pedidos y Rastreo', () => {
  let originalFrom;
  let server;

  before(async () => {
    originalFrom = supabaseAdmin.from;
    supabaseAdmin.from = (t) => createBuilder(t);

    const app = express();
    app.use(express.json());
    app.use('/rastreo', rastreoRouter);
    app.use(globalErrorHandler);
    await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  });

  after(async () => {
    supabaseAdmin.from = originalFrom;
    await new Promise((r) => server.close(r));
  });

  beforeEach(() => {
    simulateMissingGeoColumns = false;
    db.clientes = [];
    db.pedidos = [];
    db.evidencias = [];
    db.sucursales = [{ id: 'suc-1', org_id: ORG_A, nombre: 'Centro' }];
    db.servicios_extras = [
      {
        id: EXTRA_DOM_ID,
        org_id: ORG_A,
        nombre: 'Servicio a domicilio (Entrega)',
        descripcion: 'Entrega a domicilio',
        tipo_cobro: 'fijo',
        precio: 25,
        icono: 'local_shipping',
        orden: 1,
        activo: true,
        disponible_cliente: true,
        etapa_limite_cliente: 'listo',
        requiere_direccion: true,
      },
    ];
  });

  it('ClientesService normaliza latitud/longitud a 6 decimales, permite limpiar y degrada si faltan columnas 007', async () => {
    const creado = await ClientesService.crearCliente(ORG_A, {
      nombre: 'Elena Ruiz',
      telefono: '5512345678',
      direccion: 'Calle Sol 10',
      latitud: 17.551234567,
      longitud: -99.501234567,
    });
    assert.equal(creado.latitud, 17.551235);
    assert.equal(creado.longitud, -99.501235);
    assert.ok(creado.ubicacion_actualizada_at);

    const limpiado = await ClientesService.actualizarCliente(creado.id, ORG_A, {
      latitud: null,
      longitud: null,
    });
    assert.equal(limpiado.latitud, null);
    assert.equal(limpiado.longitud, null);
    assert.equal(limpiado.ubicacion_actualizada_at, null);

    simulateMissingGeoColumns = true;
    const sinGeo = await ClientesService.crearCliente(ORG_A, {
      nombre: 'Fallback Sin Geo',
      telefono: '5598765432',
      latitud: 17.55,
      longitud: -99.5,
    });
    assert.equal(sinGeo.nombre, 'Fallback Sin Geo');
    assert.equal('latitud' in sinGeo, false);
  });

  it('PedidosService sincroniza GPS al entregar con guardar_ubicacion_cliente y mapea coords con fallback 007', async () => {
    db.clientes.push({
      id: 'cli-1',
      org_id: ORG_A,
      nombre: 'Mario Soto',
      telefono: '7471112233',
      direccion: null,
      permite_whatsapp: true,
      apto_promociones: false,
      latitud: null,
      longitud: null,
    });
    db.pedidos.push({
      id: 'ped-1',
      org_id: ORG_A,
      folio: 'LAV-GPS1',
      cliente_id: 'cli-1',
      sucursal_id: 'suc-1',
      estado: 'listo',
      descripcion: '4 kg lavado',
      monto_total: 120,
      saldo_pendiente: 0,
      descuento_aplicado: 0,
      promo_canjeada: false,
      puntos_generados: false,
      direccion_entrega: 'Av. Insurgentes 55',
    });

    const actualizado = await PedidosService.actualizarPedido('ped-1', ORG_A, {
      estado: 'entregado',
      direccion_entrega: 'Av. Insurgentes 55',
      entrega_lat: 17.5512349,
      entrega_lng: -99.5009871,
      guardar_ubicacion_cliente: true,
    });
    assert.equal(actualizado.entrega_lat, 17.551235);
    assert.equal(actualizado.entrega_lng, -99.500987);
    assert.equal(db.clientes[0].latitud, 17.551235);
    assert.equal(db.clientes[0].longitud, -99.500987);
    assert.equal(db.clientes[0].direccion, 'Av. Insurgentes 55');
    assert.ok(db.clientes[0].ubicacion_actualizada_at);

    const obtenido = await PedidosService.obtenerPedido('ped-1', ORG_A);
    assert.equal(obtenido.cliente_lat, 17.551235);
    assert.equal(obtenido.cliente_lng, -99.500987);
    assert.equal(obtenido.cliente_direccion, 'Av. Insurgentes 55');

    const paginado = await PedidosService.listarPedidosPaginados(ORG_A, { activo: 'false' });
    assert.equal(paginado.data.length, 1);
    assert.equal(paginado.data[0].cliente_lat, 17.551235);

    simulateMissingGeoColumns = true;
    const paginadoFallback = await PedidosService.listarPedidosPaginados(ORG_A, { activo: 'false' });
    assert.equal(paginadoFallback.data.length, 1);
  });

  it('POST /rastreo/:orgId/:folio/extras acepta GPS sin texto, rechaza fuera de rango, actualiza sin cobrar doble y limpia al desactivar', async () => {
    db.clientes.push({
      id: 'cli-r1',
      org_id: ORG_A,
      nombre: 'Laura Diaz',
      direccion: null,
      latitud: null,
      longitud: null,
      apto_promociones: false,
      monedero: 0,
      contador_servicios: 0,
    });
    db.pedidos.push({
      id: 'ped-r1',
      org_id: ORG_A,
      folio: 'LAV-RGEO',
      cliente_id: 'cli-r1',
      estado: 'listo',
      descripcion: '5 kg ropa',
      monto_total: 100,
      saldo_pendiente: 50,
      descuento_aplicado: 0,
      promo_canjeada: false,
      kilos_base: 5,
      extras_aplicados: [],
      direccion_entrega: null,
      entrega_lat: null,
      entrega_lng: null,
    });

    const invalida = await requestJson(server, 'POST', `/rastreo/${ORG_A}/LAV-RGEO/extras`, {
      body: { extra_id: EXTRA_DOM_ID, habilitado: true, entrega_lat: 120, entrega_lng: -99.5 },
    });
    assert.equal(invalida.status, 400);

    const soloUna = await requestJson(server, 'POST', `/rastreo/${ORG_A}/LAV-RGEO/extras`, {
      body: { extra_id: EXTRA_DOM_ID, habilitado: true, entrega_lat: 17.55 },
    });
    assert.equal(soloUna.status, 400);

    const activar = await requestJson(server, 'POST', `/rastreo/${ORG_A}/LAV-RGEO/extras`, {
      body: { extra_id: EXTRA_DOM_ID, habilitado: true, entrega_lat: 17.554321, entrega_lng: -99.501122 },
    });
    assert.equal(activar.status, 200);
    assert.equal(activar.body.detalle.total, 125);
    assert.equal(activar.body.detalle.entrega_lat, 17.554321);
    assert.equal(activar.body.detalle.entrega_lng, -99.501122);
    assert.equal(activar.body.detalle.direccion_entrega, 'Ubicación GPS compartida');
    assert.equal(db.clientes[0].latitud, 17.554321);
    assert.equal(db.clientes[0].longitud, -99.501122);

    // Actualizar coords sin cobrar doble
    const actualizarCoords = await requestJson(server, 'POST', `/rastreo/${ORG_A}/LAV-RGEO/extras`, {
      body: { extra_id: EXTRA_DOM_ID, habilitado: true, entrega_lat: 17.559999, entrega_lng: -99.509999 },
    });
    assert.equal(actualizarCoords.status, 200);
    assert.equal(actualizarCoords.body.detalle.total, 125);
    assert.equal(actualizarCoords.body.detalle.entrega_lat, 17.559999);

    // Desactivar limpia direccion y coords
    const desactivar = await requestJson(server, 'POST', `/rastreo/${ORG_A}/LAV-RGEO/extras`, {
      body: { extra_id: EXTRA_DOM_ID, habilitado: false },
    });
    assert.equal(desactivar.status, 200);
    assert.equal(desactivar.body.detalle.total, 100);
    assert.equal(desactivar.body.detalle.direccion_entrega, null);
    assert.equal(desactivar.body.detalle.entrega_lat, null);
    assert.equal(desactivar.body.detalle.entrega_lng, null);
  });

  it('GeocodingService resuelve con Nominatim + viewbox + cache, cae a Photon y maneja fallos sin error', async () => {
    const origFetch = globalThis.fetch;
    GeocodingService.limpiarCache();
    db.clientes.push({
      id: 'cli-bias',
      org_id: ORG_A,
      nombre: 'Bias',
      latitud: 17.55,
      longitud: -99.5,
    });

    try {
      const llamadas = [];
      globalThis.fetch = async (url) => {
        llamadas.push(String(url));
        return {
          ok: true,
          json: async () => [
            { lat: '17.5512349', lon: '-99.5012349', display_name: '6 Poniente 603, Chilpancingo, Guerrero' },
          ],
        };
      };

      const r1 = await GeocodingService.geocodificarDireccion(ORG_A, '6 poniente 603');
      assert.equal(r1.encontrado, true);
      assert.equal(r1.fuente, 'nominatim');
      assert.equal(r1.lat, 17.551235);
      assert.equal(r1.lng, -99.501235);
      assert.ok(llamadas[0].includes('viewbox='));

      // Segunda llamada usa caché (no repite fetch)
      const r2 = await GeocodingService.geocodificarDireccion(ORG_A, '6 poniente 603');
      assert.equal(r2.encontrado, true);
      assert.equal(llamadas.length, 1);

      // Si Nominatim devuelve [] cae a Photon
      globalThis.fetch = async (url) => {
        const s = String(url);
        if (s.includes('nominatim')) {
          return { ok: true, json: async () => [] };
        }
        return {
          ok: true,
          json: async () => ({
            features: [
              {
                geometry: { coordinates: [-99.505, 17.555] },
                properties: { countrycode: 'MX', street: 'Av. Juárez', housenumber: '12', city: 'Chilpancingo' },
              },
            ],
          }),
        };
      };
      const rPhoton = await GeocodingService.geocodificarDireccion(ORG_A, 'Av. Juárez 12');
      assert.equal(rPhoton.encontrado, true);
      assert.equal(rPhoton.fuente, 'photon');
      assert.equal(rPhoton.lat, 17.555);
      assert.equal(rPhoton.lng, -99.505);

      // Si ambos fallan retorna { encontrado: false } sin lanzar excepción
      globalThis.fetch = async () => {
        throw new Error('Network error');
      };
      const rFail = await GeocodingService.geocodificarDireccion(ORG_A, 'calle inexistente 999');
      assert.deepEqual(rFail, { encontrado: false });

      // Ubicación base usa centroide de clientes con GPS y retorna null si no hay
      const baseOk = await GeocodingService.obtenerUbicacionBase(ORG_A);
      assert.deepEqual(baseOk, { lat: 17.55, lng: -99.5 });

      GeocodingService.limpiarCache();
      db.clientes = [];
      const baseNull = await GeocodingService.obtenerUbicacionBase(ORG_A);
      assert.equal(baseNull, null);

      // Sucursal con GPS tiene prioridad sobre centroide de clientes
      db.clientes = [{ id: 'cli-c1', org_id: ORG_A, nombre: 'C1', latitud: 19.4, longitud: -99.1 }];
      db.sucursales = [{ id: 'suc-geo', org_id: ORG_A, nombre: 'Centro', activo: true, latitud: 17.595, longitud: -99.175 }];
      GeocodingService.limpiarCache();
      const baseSuc = await GeocodingService.obtenerUbicacionBase(ORG_A);
      assert.deepEqual(baseSuc, { lat: 17.595, lng: -99.175 });

      // sugerirDirecciones usa Photon (filtra MX) y cachea, cae a Nominatim si Photon devuelve []
      const llamadasSug = [];
      globalThis.fetch = async (url) => {
        const s = String(url);
        llamadasSug.push(s);
        if (s.includes('photon.komoot.io/api')) {
          return {
            ok: true,
            json: async () => ({
              features: [
                {
                  geometry: { coordinates: [-99.181, 17.5965] },
                  properties: { countrycode: 'MX', street: '6 Poniente', housenumber: '603', district: 'Centro', city: 'Chilapa', state: 'Guerrero' },
                },
                {
                  geometry: { coordinates: [-3.7, 40.4] },
                  properties: { countrycode: 'ES', name: 'Calle Poniente' },
                },
              ],
            }),
          };
        }
        return { ok: true, json: async () => [] };
      };
      const sug1 = await GeocodingService.sugerirDirecciones(ORG_A, '6 poniente');
      assert.equal(sug1.length, 1);
      assert.equal(sug1[0].fuente, 'photon');
      assert.ok(sug1[0].direccion_completa.includes('6 Poniente 603'));
      const sug2 = await GeocodingService.sugerirDirecciones(ORG_A, '6 poniente');
      assert.equal(sug2.length, 1);
      assert.equal(llamadasSug.length, 1);

      globalThis.fetch = async (url) => {
        const s = String(url);
        if (s.includes('photon')) return { ok: true, json: async () => ({ features: [] }) };
        return {
          ok: true,
          json: async () => [
            {
              lat: '17.597',
              lon: '-99.182',
              address: { road: 'Av. Insurgentes', house_number: '10', city: 'Chilapa', state: 'Guerrero' },
            },
          ],
        };
      };
      const sugNom = await GeocodingService.sugerirDirecciones(ORG_A, 'av insurgentes');
      assert.equal(sugNom.length, 1);
      assert.equal(sugNom[0].fuente, 'nominatim');

      // obtenerDireccionPorCoordenadas usa Nominatim reverse y cae a Photon reverse
      globalThis.fetch = async (url) => {
        const s = String(url);
        if (s.includes('nominatim.openstreetmap.org/reverse')) {
          return {
            ok: true,
            json: async () => ({
              address: { road: '6 Poniente', house_number: '603', suburb: 'Centro', city: 'Chilapa de Álvarez', state: 'Guerrero' },
            }),
          };
        }
        return { ok: false, json: async () => ({}) };
      };
      const rev1 = await GeocodingService.obtenerDireccionPorCoordenadas(17.5965, -99.181);
      assert.equal(rev1.encontrado, true);
      assert.equal(rev1.fuente, 'nominatim');
      assert.ok(rev1.direccion.includes('6 Poniente 603'));

      globalThis.fetch = async (url) => {
        const s = String(url);
        if (s.includes('nominatim')) return { ok: false, json: async () => ({}) };
        return {
          ok: true,
          json: async () => ({
            features: [{ properties: { street: 'Calle Norte', housenumber: '12', city: 'Chilapa', state: 'Guerrero' } }],
          }),
        };
      };
      const rev2 = await GeocodingService.obtenerDireccionPorCoordenadas(17.6111, -99.2111);
      assert.equal(rev2.encontrado, true);
      assert.equal(rev2.fuente, 'photon');

      // calcularDistanciaMoto usa OSRM ruta real y cae a Haversine si OSRM falla
      globalThis.fetch = async () => ({
        ok: true,
        json: async () => ({
          code: 'Ok',
          routes: [{ distance: 2450, duration: 480 }],
        }),
      });
      const distRuta = await GeocodingService.calcularDistanciaMoto(
        { lat: 17.595, lng: -99.175 },
        { lat: 17.605, lng: -99.185 }
      );
      assert.equal(distRuta.tipo, 'ruta');
      assert.equal(distRuta.distancia_metros, 2450);
      assert.equal(distRuta.distancia_km, 2.45);
      assert.equal(distRuta.tiempo_moto_min, 7); // round(480 * 0.88 / 60)

      globalThis.fetch = async () => {
        throw new Error('OSRM down');
      };
      const distEst = await GeocodingService.calcularDistanciaMoto(
        { lat: 17.58, lng: -99.17 },
        { lat: 17.6, lng: -99.19 }
      );
      assert.equal(distEst.tipo, 'estimada');
      assert.ok(distEst.distancia_km > 2);
      assert.ok(distEst.tiempo_moto_min >= 4);

      // No enviar lang=es a Photon y preservar número exterior en búsquedas locales
      GeocodingService.limpiarCache();
      db.sucursales = [{ id: 'suc-chi', org_id: ORG_A, nombre: 'Centro', activo: true, latitud: 17.595, longitud: -99.175 }];
      const urlsSinLangEs = [];
      globalThis.fetch = async (url) => {
        const s = String(url);
        urlsSinLangEs.push(s);
        if (s.includes('photon.komoot.io/api')) {
          const qParam = new URL(s).searchParams.get('q') || '';
          if (qParam.includes('603')) {
            // Simula Photon devolviendo Cholula (lejos) para "6 poniente 603"
            return {
              ok: true,
              json: async () => ({
                features: [
                  {
                    geometry: { coordinates: [-98.298, 19.054] },
                    properties: {
                      countrycode: 'MX',
                      street: 'Calle 6 Poniente',
                      housenumber: '603',
                      city: 'San Andrés Cholula',
                      state: 'Puebla',
                    },
                  },
                ],
              }),
            };
          }
          if (qParam.toLowerCase() === '6 poniente') {
            return {
              ok: true,
              json: async () => ({
                features: [
                  {
                    geometry: { coordinates: [-99.181, 17.5964] },
                    properties: {
                      countrycode: 'MX',
                      name: 'Calle 6 Poniente',
                      city: 'Chilapa de Álvarez',
                      state: 'Guerrero',
                    },
                  },
                ],
              }),
            };
          }
          return { ok: true, json: async () => ({ features: [] }) };
        }
        if (s.includes('photon.komoot.io/reverse')) {
          return {
            ok: true,
            json: async () => ({
              features: [{ properties: { street: 'Prolongación 6 Poniente', city: 'Chilapa de Álvarez', state: 'Guerrero' } }],
            }),
          };
        }
        if (s.includes('nominatim.openstreetmap.org/search')) {
          const qParam = new URL(s).searchParams.get('q') || '';
          if (qParam.toLowerCase().includes('progreso')) {
            return {
              ok: true,
              json: async () => [
                {
                  lat: '17.599765',
                  lon: '-99.184935',
                  address: {
                    road: 'Calle Progreso',
                    town: 'Chilapa de Álvarez',
                    state: 'Guerrero',
                  },
                },
              ],
            };
          }
          return { ok: true, json: async () => [] };
        }
        return { ok: false, json: async () => ({}) };
      };

      const sug603 = await GeocodingService.sugerirDirecciones(ORG_A, '6 poniente 603');
      assert.equal(sug603[0].titulo, 'Calle 6 Poniente 603');
      assert.equal(sug603[0].direccion_completa, 'Calle 6 Poniente 603, Chilapa de Álvarez, Guerrero');

      const sugProgreso = await GeocodingService.sugerirDirecciones(ORG_A, 'Calle Progreso 45, Chilapa');
      assert.equal(sugProgreso[0].titulo, 'Calle Progreso 45');
      assert.ok(sugProgreso[0].direccion_completa.startsWith('Calle Progreso 45,'));

      const sugSinDuplicar = await GeocodingService.sugerirDirecciones(ORG_A, '6 poniente');
      assert.equal(sugSinDuplicar[0].titulo, 'Calle 6 Poniente');
      assert.equal(sugSinDuplicar[0].direccion_completa, 'Calle 6 Poniente, Chilapa de Álvarez, Guerrero');

      await GeocodingService.obtenerDireccionPorCoordenadas(17.5966, -99.1779);
      const urlsPhoton = urlsSinLangEs.filter((u) => u.includes('photon.komoot.io'));
      assert.ok(urlsPhoton.length >= 2);
      for (const u of urlsPhoton) {
        assert.equal(u.includes('lang=es'), false, `No debe enviar lang=es a Photon: ${u}`);
      }
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';

// Variables de entorno requeridas antes de importar dist/lib/supabase.js
process.env.SUPABASE_URL = 'http://127.0.0.1:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-service-role-key';
process.env.SUPABASE_ANON_KEY = 'dummy-anon-key';

const supabaseMod = await import('../dist/lib/supabase.js');
const serviciosServiceMod = await import('../dist/services/servicios.service.js');
const serviciosRouteMod = await import('../dist/routes/servicios.js');
const errorMod = await import('../dist/lib/error.js');

const supabaseAdmin = supabaseMod.supabaseAdmin ?? supabaseMod.default.supabaseAdmin;
const supabaseAnon = supabaseMod.supabaseAnon ?? supabaseMod.default.supabaseAnon;
const SERVICIOS_CATALOGO_BASE =
  serviciosServiceMod.SERVICIOS_CATALOGO_BASE ?? serviciosServiceMod.default.SERVICIOS_CATALOGO_BASE;
const serviciosRouter = serviciosRouteMod.default?.default ?? serviciosRouteMod.default;
const globalErrorHandler = errorMod.globalErrorHandler ?? errorMod.default.globalErrorHandler;

const ORG_A = 'aaaa0000-0000-4000-8000-000000000001';
const ORG_B = 'bbbb0000-0000-4000-8000-000000000002';
const SRV_1 = '11111111-1111-4111-8111-111111111111';
const SRV_2 = '22222222-2222-4222-8222-222222222222';
const SRV_3 = '33333333-3333-4333-8333-333333333333';
const SRV_B1 = '44444444-4444-4444-8444-444444444444';
const SRV_MISSING = '99999999-9999-4999-8999-999999999999';
const USER_A = { id: 'user-qa-srv-a', email: 'qa-srv-a@nanoclean.local' };
const USER_MULTI = { id: 'user-qa-srv-multi', email: 'qa-srv-multi@nanoclean.local' };
const USER_NO_ORG = { id: 'user-qa-srv-noorg', email: 'qa-srv-noorg@nanoclean.local' };
const AUTH_A = { authorization: 'Bearer token-a' };
const AUTH_MULTI = { authorization: 'Bearer token-multi' };
const AUTH_NO_ORG = { authorization: 'Bearer token-no-org' };
const DUP_ERR = { code: '23505', message: 'duplicate key value violates unique constraint' };
const dbState = { servicios: [], membresias: [], injectedError: null, queryLog: [] };

const cloneVal = (val) => (val === undefined ? undefined : structuredClone(val));
const getServiciosQueries = () => dbState.queryLog.filter((q) => q.table === 'servicios');
const uniqueKey = (row) =>
  `${String(row.org_id ?? '').trim()}::${String(row.nombre ?? '').trim().toLowerCase()}::${typeof row.variante === 'string' ? row.variante.trim().toLowerCase() : ''}`;

function projectRow(row, selectCols) {
  if (!selectCols || selectCols.trim() === '*') return cloneVal(row);
  const projected = {};
  for (const col of selectCols.split(',').map((c) => c.trim()).filter(Boolean)) {
    projected[col] = col in row ? cloneVal(row[col]) : undefined;
  }
  return projected;
}

function ilikeToRegex(pattern) {
  let out = '^';
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === '\\' && i + 1 < pattern.length) { i += 1; out += pattern[i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
    else if (ch === '%') out += '.*';
    else if (ch === '_') out += '.';
    else out += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`${out}$`, 'i');
}

function matchesOr(row, expr) {
  if (!expr) return true;
  const clauses = [];
  let cur = '';
  for (let i = 0; i < expr.length; i += 1) {
    if (expr[i] === '\\' && i + 1 < expr.length) { cur += `\\${expr[i + 1]}`; i += 1; }
    else if (expr[i] === ',') { clauses.push(cur.trim()); cur = ''; }
    else cur += expr[i];
  }
  if (cur.trim()) clauses.push(cur.trim());
  return clauses.some((clause) => {
    const m = clause.match(/^([a-z_][a-z0-9_]*)\.ilike\.(.+)$/i);
    return Boolean(m && typeof row[m[1]] === 'string' && ilikeToRegex(m[2]).test(row[m[1]]));
  });
}

const formatResult = (projected, mode) =>
  mode === 'maybeSingle'
    ? { data: projected[0] ?? null, error: null }
    : mode === 'single'
      ? projected.length === 0 ? { data: null, error: { code: 'PGRST116', message: 'Row not found' } } : { data: projected[0], error: null }
      : { data: projected, error: null };

function createSupabaseBuilder(tableName) {
  const s = { table: tableName, operation: 'select', selectCols: null, eqFilters: [], orExpr: null, orders: [], payload: null };

  function runQuery(mode) {
    dbState.queryLog.push({
      table: s.table, operation: s.operation, eqFilters: s.eqFilters.map((f) => ({ ...f })),
      orExpr: s.orExpr, orders: s.orders.map((o) => ({ ...o })), payload: cloneVal(s.payload),
    });
    if (dbState.injectedError) return { data: null, error: dbState.injectedError };
    const source = s.table === 'servicios' ? dbState.servicios : s.table === 'organizacion_miembros' ? dbState.membresias : [];

    if (s.operation === 'insert') {
      const items = Array.isArray(s.payload) ? s.payload : [s.payload];
      const now = new Date().toISOString();
      const keys = s.table === 'servicios' ? new Set(source.map(uniqueKey)) : null;
      const created = [];
      for (const raw of items) {
        const item = cloneVal(raw);
        const row = { id: item.id ?? crypto.randomUUID(), created_at: item.created_at ?? now, updated_at: item.updated_at ?? now, ...item };
        if (keys) {
          const key = uniqueKey(row);
          if (keys.has(key)) return { data: null, error: DUP_ERR };
          keys.add(key);
        }
        created.push(row);
      }
      source.push(...created);
      return formatResult(created.map((r) => projectRow(r, s.selectCols)), mode);
    }

    if (s.operation === 'update') {
      const idxs = source.reduce((acc, row, i) => (s.eqFilters.every((f) => row[f.col] === f.val) ? [...acc, i] : acc), []);
      if (idxs.length === 0) return formatResult([], mode);
      const idxSet = new Set(idxs);
      const candidates = idxs.map((idx) => ({ ...source[idx], ...cloneVal(s.payload) }));
      if (s.table === 'servicios') {
        const otherKeys = new Set(source.filter((_, i) => !idxSet.has(i)).map(uniqueKey));
        for (const cand of candidates) {
          const key = uniqueKey(cand);
          if (otherKeys.has(key)) return { data: null, error: DUP_ERR };
          otherKeys.add(key);
        }
      }
      idxs.forEach((idx, pos) => { source[idx] = candidates[pos]; });
      return formatResult(candidates.map((r) => projectRow(r, s.selectCols)), mode);
    }

    if (s.operation === 'delete') {
      const deleted = source.filter((row) => s.eqFilters.every((f) => row[f.col] === f.val));
      const kept = source.filter((row) => !s.eqFilters.every((f) => row[f.col] === f.val));
      source.splice(0, source.length, ...kept);
      return formatResult(deleted.map((r) => projectRow(r, s.selectCols)), mode);
    }

    let rows = source.filter((r) => s.eqFilters.every((f) => r[f.col] === f.val) && matchesOr(r, s.orExpr));
    if (s.orders.length > 0) {
      rows = [...rows].sort((a, b) => {
        for (const ord of s.orders) {
          const [av, bv] = [a[ord.col], b[ord.col]];
          if (av === bv) continue;
          if (av == null) return ord.ascending ? -1 : 1;
          if (bv == null) return ord.ascending ? 1 : -1;
          if (typeof av === 'number' && typeof bv === 'number') return ord.ascending ? av - bv : bv - av;
          return ord.ascending ? (String(av) < String(bv) ? -1 : 1) : (String(av) < String(bv) ? 1 : -1);
        }
        return 0;
      });
    }
    return formatResult(rows.map((r) => projectRow(r, s.selectCols)), mode);
  }

  const builder = {
    select(cols) { s.selectCols = cols; return builder; },
    eq(col, val) { s.eqFilters.push({ col, val }); return builder; },
    or(expr) { s.orExpr = expr; return builder; },
    order(col, opts) { s.orders.push({ col, ascending: opts?.ascending ?? true }); return builder; },
    insert(payload) { s.operation = 'insert'; s.payload = cloneVal(payload); return builder; },
    update(payload) { s.operation = 'update'; s.payload = cloneVal(payload); return builder; },
    delete() { s.operation = 'delete'; return builder; },
    maybeSingle() { return Promise.resolve(runQuery('maybeSingle')); },
    single() { return Promise.resolve(runQuery('single')); },
    then(onFulfilled, onRejected) { return Promise.resolve(runQuery('many')).then(onFulfilled, onRejected); },
  };
  return builder;
}

const buildServicioRow = (overrides = {}) => ({
  id: crypto.randomUUID(), org_id: ORG_A, nombre: 'Lavado normal', variante: null,
  categoria: 'por_kilo', tipo_cobro: 'kg', precio: 22, minimo_kg: 3, icono: 'local_laundry_service',
  orden: 10, activo: true, created_at: '2026-11-01T10:00:00.000Z', updated_at: '2026-11-01T10:00:00.000Z',
  ...overrides,
});

function requestJson(server, method, pathWithQuery, { headers = {}, body } = {}) {
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const serialized = body !== undefined ? JSON.stringify(body) : null;
  const reqHeaders = serialized !== null
    ? { ...headers, 'content-type': 'application/json', 'content-length': Buffer.byteLength(serialized) }
    : { ...headers };
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: pathWithQuery, method, headers: reqHeaders }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode ?? 0, body: raw ? JSON.parse(raw) : null });
      });
    });
    req.on('error', reject);
    if (serialized !== null) req.write(serialized);
    req.end();
  });
}

describe('Catalogo de servicios HTTP /servicios', () => {
  let originalFrom, originalGetUser, server;
  const api = (method, path, opts = {}) => requestJson(server, method, path, { headers: AUTH_A, ...opts });
  const usersByToken = { 'token-a': USER_A, 'token-multi': USER_MULTI, 'token-no-org': USER_NO_ORG };

  before(async () => {
    originalFrom = supabaseAdmin.from;
    originalGetUser = supabaseAnon.auth.getUser;
    supabaseAdmin.from = (tableName) => createSupabaseBuilder(tableName);
    supabaseAnon.auth.getUser = async (token) =>
      usersByToken[token] ? { data: { user: usersByToken[token] }, error: null } : { data: { user: null }, error: { message: 'Invalid token' } };
    const app = express();
    app.use(express.json());
    app.use('/servicios', serviciosRouter);
    app.use(globalErrorHandler);
    await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    supabaseAdmin.from = originalFrom;
    supabaseAnon.auth.getUser = originalGetUser;
  });

  beforeEach(() => {
    Object.assign(dbState, {
      servicios: [], injectedError: null, queryLog: [],
      membresias: [{ user_id: USER_A.id, org_id: ORG_A }, { user_id: USER_MULTI.id, org_id: ORG_A }, { user_id: USER_MULTI.id, org_id: ORG_B }],
    });
  });

  describe('1) GET /servicios listado, normalizacion y filtros', () => {
    it('ordena por orden ASC, nombre ASC, variante ASC NULLS FIRST y normaliza precio/minimo_kg numericos', async () => {
      dbState.servicios = [
        buildServicioRow({ id: 's-alm', orden: 20, nombre: 'Almohada', variante: null, categoria: 'otros', tipo_cobro: 'pieza', precio: '45.00', minimo_kg: null }),
        buildServicioRow({ id: 's-cob-q', orden: 10, nombre: 'Cobija', variante: 'Queen', categoria: 'cobijas', tipo_cobro: 'pieza', precio: '85.00', minimo_kg: null }),
        buildServicioRow({ id: 's-cob-i', orden: 10, nombre: 'Cobija', variante: 'Individual', categoria: 'cobijas', tipo_cobro: 'pieza', precio: '55.00', minimo_kg: null }),
        buildServicioRow({ id: 's-cob-n', orden: 10, nombre: 'Cobija', variante: null, categoria: 'cobijas', tipo_cobro: 'pieza', precio: '50.00', minimo_kg: null }),
        buildServicioRow({ id: 's-botas', orden: 10, nombre: 'Botas', variante: 'Adulto', categoria: 'calzado', tipo_cobro: 'par', precio: '120.50', minimo_kg: '5.00' }),
        buildServicioRow({ id: 's-lav', orden: 5, nombre: 'Lavado normal', variante: null, categoria: 'por_kilo', tipo_cobro: 'kg', precio: '22.456', minimo_kg: '3.50' }),
        buildServicioRow({ id: 's-orgb', org_id: ORG_B, orden: 1, nombre: 'Ajeno', precio: '999.00' }),
      ];
      const res = await api('GET', '/servicios');
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.map((s) => s.id), ['s-lav', 's-botas', 's-cob-n', 's-cob-i', 's-cob-q', 's-alm']);
      assert.deepEqual([typeof res.body[0].precio, res.body[0].precio, typeof res.body[0].minimo_kg, res.body[0].minimo_kg], ['number', 22.46, 'number', 3.5]);
      assert.deepEqual([res.body[1].precio, res.body[1].minimo_kg], [120.5, null]);
    });

    it('filtra por activo, categoria, tipo_cobro y q case-insensitive y rechaza 400 en query invalida', async () => {
      dbState.servicios = [
        buildServicioRow({ id: 'f-1', nombre: 'Lavado express', variante: null, categoria: 'por_kilo', tipo_cobro: 'kg', activo: true, orden: 1 }),
        buildServicioRow({ id: 'f-2', nombre: 'Cobija ligera', variante: 'King', categoria: 'cobijas', tipo_cobro: 'pieza', activo: true, orden: 2 }),
        buildServicioRow({ id: 'f-3', nombre: 'Tenis', variante: 'Adulto', categoria: 'calzado', tipo_cobro: 'par', activo: false, orden: 3 }),
      ];
      assert.deepEqual((await api('GET', '/servicios?activo=1')).body.map((s) => s.id), ['f-1', 'f-2']);
      assert.deepEqual((await api('GET', '/servicios?activo=false')).body.map((s) => s.id), ['f-3']);
      assert.deepEqual((await api('GET', '/servicios?categoria=calzado&tipo_cobro=par')).body.map((s) => s.id), ['f-3']);
      assert.deepEqual((await api('GET', '/servicios?q=EXPRESS')).body.map((s) => s.id), ['f-1']);
      assert.deepEqual((await api('GET', '/servicios?q=king')).body.map((s) => s.id), ['f-2']);
      for (const qs of ['activo=si', 'activo=2', 'categoria=premium', 'tipo_cobro=litro', `q=${'a'.repeat(101)}`]) {
        dbState.queryLog = [];
        assert.equal((await api('GET', `/servicios?${qs}`)).status, 400, `Expected 400 for ${qs}`);
        assert.equal(getServiciosQueries().length, 0);
      }
    });
  });

  describe('2) POST /servicios alta, normalizacion y validaciones', () => {
    it('crea 201 aplicando trim, variante vacia a null y minimo_kg null si tipo_cobro no es kg', async () => {
      const resPieza = await api('POST', '/servicios', {
        body: { nombre: '  Edredon especial  ', variante: '   ', categoria: 'cobijas', tipo_cobro: 'pieza', precio: 95.456, minimo_kg: 4 },
      });
      assert.equal(resPieza.status, 201);
      assert.deepEqual(
        [resPieza.body.org_id, resPieza.body.nombre, resPieza.body.variante, resPieza.body.precio, resPieza.body.minimo_kg, resPieza.body.icono, resPieza.body.orden, resPieza.body.activo],
        [ORG_A, 'Edredon especial', null, 95.46, null, 'local_laundry_service', 0, true]
      );
      const resKg = await api('POST', '/servicios', {
        body: { nombre: '  Lavado delicado  ', variante: '  Blanca  ', categoria: 'por_kilo', tipo_cobro: 'kg', precio: 0, minimo_kg: 2.5, icono: ' wash ', orden: 15, activo: false },
      });
      assert.equal(resKg.status, 201);
      assert.deepEqual([resKg.body.variante, resKg.body.precio, resKg.body.minimo_kg, resKg.body.icono, resKg.body.orden, resKg.body.activo], ['Blanca', 0, 2.5, 'wash', 15, false]);
    });

    it('retorna 409 ante duplicado (nombre, variante) case/trim-insensitive incluyendo variante null vs vacia', async () => {
      assert.equal((await api('POST', '/servicios', { body: { nombre: 'Lavado normal', variante: null, categoria: 'por_kilo', tipo_cobro: 'kg', precio: 22 } })).status, 201);
      const dupNull = await api('POST', '/servicios', { body: { nombre: '  LAVADO NORMAL ', variante: '   ', categoria: 'por_kilo', tipo_cobro: 'kg', precio: 30 } });
      assert.equal(dupNull.status, 409);
      assert.deepEqual(dupNull.body, { error: 'Ya existe un servicio con ese nombre y variante.' });
      assert.equal((await api('POST', '/servicios', { body: { nombre: 'Tenis', variante: 'Adulto', categoria: 'calzado', tipo_cobro: 'par', precio: 85 } })).status, 201);
      assert.equal((await api('POST', '/servicios', { body: { nombre: '  tenis ', variante: '  ADULTO ', categoria: 'calzado', tipo_cobro: 'par', precio: 90 } })).status, 409);
      assert.equal((await api('POST', '/servicios', { body: { nombre: 'Tenis', variante: 'Infantil', categoria: 'calzado', tipo_cobro: 'par', precio: 65 } })).status, 201);
      assert.equal(dbState.servicios.length, 3);
    });

    it('rechaza 400 en payloads invalidos sin insertar registros', async () => {
      const base = { nombre: 'Planchado', categoria: 'otros', tipo_cobro: 'pieza', precio: 20 };
      const invalidBodies = [
        { ...base, precio: -0.01 }, { ...base, nombre: '' }, { ...base, nombre: '   ' }, { ...base, nombre: 'X'.repeat(81) },
        { ...base, categoria: 'tintoreria' }, { ...base, tipo_cobro: 'litro' }, { ...base, minimo_kg: 0 }, { ...base, orden: -1 },
      ];
      for (const body of invalidBodies) {
        dbState.queryLog = [];
        assert.equal((await api('POST', '/servicios', { body })).status, 400);
        assert.equal(getServiciosQueries().length, 0);
      }
      assert.equal(dbState.servicios.length, 0);
    });
  });

  describe('3) PUT /servicios/:id actualizacion parcial, errores y colisiones', () => {
    it('preserva minimo_kg y activo al cambiar solo precio y limpia minimo_kg al cambiar kg a par', async () => {
      dbState.servicios = [
        buildServicioRow({ id: SRV_1, nombre: 'Lavado normal', variante: 'Estandar', categoria: 'por_kilo', tipo_cobro: 'kg', precio: 22, minimo_kg: 3, activo: false, orden: 10 }),
      ];
      const onlyPrice = await api('PUT', `/servicios/${SRV_1}`, { body: { precio: 28.5 } });
      assert.equal(onlyPrice.status, 200);
      assert.deepEqual([onlyPrice.body.precio, onlyPrice.body.minimo_kg, onlyPrice.body.activo, onlyPrice.body.variante], [28.5, 3, false, 'Estandar']);
      const toPar = await api('PUT', `/servicios/${SRV_1}`, { body: { tipo_cobro: 'par', categoria: 'calzado', variante: '   ' } });
      assert.equal(toPar.status, 200);
      assert.deepEqual([toPar.body.tipo_cobro, toPar.body.categoria, toPar.body.minimo_kg, toPar.body.variante, toPar.body.activo], ['par', 'calzado', null, null, false]);
    });

    it('retorna 400 para UUID invalido y 404 para inexistente o de otra organizacion', async () => {
      dbState.servicios = [buildServicioRow({ id: SRV_B1, org_id: ORG_B, precio: 80 })];
      for (const badId of ['no-es-uuid', '123', '11111111-1111-4111-8111-11111111111z']) {
        dbState.queryLog = [];
        const res = await api('PUT', `/servicios/${badId}`, { body: { precio: 50 } });
        assert.equal(res.status, 400);
        assert.deepEqual(res.body, { error: 'El identificador del servicio debe ser un UUID válido.' });
        assert.equal(getServiciosQueries().length, 0);
      }
      for (const id of [SRV_MISSING, SRV_B1]) {
        const res = await api('PUT', `/servicios/${id}`, { body: { precio: 50 } });
        assert.equal(res.status, 404);
        assert.deepEqual(res.body, { error: 'Servicio no encontrado.' });
      }
      assert.equal(dbState.servicios[0].precio, 80);
    });

    it('retorna 409 al colisionar nombre/variante con otro servicio de la misma org sin mutar filas', async () => {
      dbState.servicios = [
        buildServicioRow({ id: SRV_1, nombre: 'Tenis', variante: 'Adulto', categoria: 'calzado', tipo_cobro: 'par', precio: 85, minimo_kg: null }),
        buildServicioRow({ id: SRV_2, nombre: 'Botas', variante: 'Adulto', categoria: 'calzado', tipo_cobro: 'par', precio: 120, minimo_kg: null }),
      ];
      const res = await api('PUT', `/servicios/${SRV_2}`, { body: { nombre: '  TENIS ', variante: ' adulto ' } });
      assert.equal(res.status, 409);
      assert.deepEqual(res.body, { error: 'Ya existe un servicio con ese nombre y variante.' });
      assert.equal(dbState.servicios.find((s) => s.id === SRV_2).nombre, 'Botas');
    });
  });

  describe('4) DELETE /servicios/:id borrado logico, fisico y errores', () => {
    it('soporta borrado logico (?soft=1 y ?soft=true) y borrado fisico sin flag retornando { ok: true }', async () => {
      dbState.servicios = [
        buildServicioRow({ id: SRV_1, nombre: 'Servicio Uno', activo: true }),
        buildServicioRow({ id: SRV_2, nombre: 'Servicio Dos', activo: true }),
        buildServicioRow({ id: SRV_3, nombre: 'Servicio Tres', activo: true }),
      ];
      const softRes = await api('DELETE', `/servicios/${SRV_1}?soft=1`);
      assert.equal(softRes.status, 200);
      assert.deepEqual(softRes.body, { ok: true });
      assert.equal(dbState.servicios.find((s) => s.id === SRV_1).activo, false);
      assert.equal((await api('DELETE', `/servicios/${SRV_3}?soft=true`)).status, 200);
      assert.equal(dbState.servicios.find((s) => s.id === SRV_3).activo, false);
      const hardRes = await api('DELETE', `/servicios/${SRV_2}`);
      assert.equal(hardRes.status, 200);
      assert.deepEqual(hardRes.body, { ok: true });
      assert.equal(dbState.servicios.find((s) => s.id === SRV_2), undefined);
      assert.deepEqual((await api('GET', '/servicios?activo=1')).body, []);
      assert.equal((await api('GET', '/servicios?activo=0')).body.length, 2);
    });

    it('retorna 400 para UUID invalido y 404 para inexistente o de otra org en ambos modos', async () => {
      dbState.servicios = [buildServicioRow({ id: SRV_B1, org_id: ORG_B, activo: true })];
      for (const suffix of ['', '?soft=1']) {
        dbState.queryLog = [];
        assert.equal((await api('DELETE', `/servicios/no-es-uuid${suffix}`)).status, 400);
        assert.equal(getServiciosQueries().length, 0);
        assert.equal((await api('DELETE', `/servicios/${SRV_MISSING}${suffix}`)).status, 404);
        assert.equal((await api('DELETE', `/servicios/${SRV_B1}${suffix}`)).status, 404);
      }
      assert.equal(dbState.servicios.length, 1);
      assert.equal(dbState.servicios[0].activo, true);
    });
  });

  describe('5) POST /servicios/seed catalogo base e idempotencia', () => {
    it('inserta los 23 servicios base en primera ejecucion y es idempotente en la segunda', async () => {
      assert.equal(SERVICIOS_CATALOGO_BASE.length, 23);
      const first = await api('POST', '/servicios/seed');
      assert.equal(first.status, 200);
      assert.deepEqual([first.body.inserted, first.body.skipped, first.body.servicios.length], [23, 0, 23]);
      assert.equal(first.body.servicios.every((s) => s.org_id === ORG_A), true);
      dbState.queryLog = [];
      const second = await api('POST', '/servicios/seed');
      assert.equal(second.status, 200);
      assert.deepEqual([second.body.inserted, second.body.skipped, second.body.servicios.length], [0, 23, 23]);
      assert.equal(getServiciosQueries().filter((q) => q.operation === 'insert').length, 0);
    });

    it('omite servicios base preexistentes editados o inactivos sin sobrescribir ni lanzar 409', async () => {
      dbState.servicios = [
        buildServicioRow({ id: SRV_1, nombre: '  lavado normal ', variante: null, categoria: 'por_kilo', tipo_cobro: 'kg', precio: 99, minimo_kg: 5, icono: 'star', orden: 1, activo: false }),
        buildServicioRow({ id: SRV_2, nombre: 'edredón', variante: '  KING ', categoria: 'cobijas', tipo_cobro: 'pieza', precio: 250, minimo_kg: null, icono: 'bed', orden: 2, activo: true }),
        buildServicioRow({ id: SRV_3, nombre: 'Cortinas sala', variante: 'Par', categoria: 'otros', tipo_cobro: 'pieza', precio: 180, minimo_kg: null, orden: 500, activo: true }),
      ];
      const res = await api('POST', '/servicios/seed');
      assert.equal(res.status, 200);
      assert.deepEqual([res.body.inserted, res.body.skipped, res.body.servicios.length], [21, 2, 24]);
      const editedInactive = res.body.servicios.find((s) => s.id === SRV_1);
      assert.deepEqual([editedInactive.precio, editedInactive.minimo_kg, editedInactive.activo, editedInactive.icono], [99, 5, false, 'star']);
      assert.equal(res.body.servicios.find((s) => s.id === SRV_2).precio, 250);
      assert.ok(res.body.servicios.find((s) => s.id === SRV_3));
    });
  });

  describe('6) Seguridad multi-tenant y guards', () => {
    it('retorna 401 sin autorizacion o token invalido y 403 sin membresia en todos los endpoints', async () => {
      const endpoints = [
        ['GET', '/servicios', undefined],
        ['POST', '/servicios', { nombre: 'Prueba', categoria: 'otros', tipo_cobro: 'pieza', precio: 10 }],
        ['PUT', `/servicios/${SRV_1}`, { precio: 20 }],
        ['DELETE', `/servicios/${SRV_1}`, undefined],
        ['POST', '/servicios/seed', undefined],
      ];
      for (const [method, path, body] of endpoints) {
        for (const headers of [{}, { authorization: 'Token formato-invalido' }, { authorization: 'Bearer invalido' }]) {
          assert.equal((await requestJson(server, method, path, { headers, body })).status, 401);
        }
        const noOrg = await requestJson(server, method, path, { headers: AUTH_NO_ORG, body });
        assert.equal(noOrg.status, 403);
        assert.deepEqual(noOrg.body, { error: 'Usuario sin organización asignada' });
        const wrongOrg = await requestJson(server, method, path, { headers: { ...AUTH_A, 'x-org-id': ORG_B }, body });
        assert.equal(wrongOrg.status, 403);
        assert.deepEqual(wrongOrg.body, { error: 'Sin membresía en la organización' });
      }
      assert.equal(getServiciosQueries().length, 0);
    });

    it('aisla estrictamente por org_id en listado, alta, edicion, borrado y seed', async () => {
      dbState.servicios = [buildServicioRow({ id: SRV_B1, org_id: ORG_B, nombre: 'Lavado normal', variante: null, precio: 500 })];
      assert.deepEqual((await api('GET', '/servicios')).body, []);
      const createdA = await api('POST', '/servicios', {
        body: { nombre: 'Lavado normal', variante: null, categoria: 'por_kilo', tipo_cobro: 'kg', precio: 25, minimo_kg: 3 },
      });
      assert.equal(createdA.status, 201);
      assert.equal(createdA.body.org_id, ORG_A);
      assert.equal((await api('PUT', `/servicios/${SRV_B1}`, { body: { precio: 1 } })).status, 404);
      assert.equal((await api('DELETE', `/servicios/${SRV_B1}`)).status, 404);
      const seedA = await api('POST', '/servicios/seed');
      assert.equal(seedA.status, 200);
      assert.deepEqual([seedA.body.inserted, seedA.body.skipped], [22, 1]);

      const queriesOrgA = getServiciosQueries();
      assert.equal(queriesOrgA.length > 0, true);
      for (const q of queriesOrgA) {
        const items = Array.isArray(q.payload) ? q.payload : [q.payload];
        assert.equal(
          q.operation === 'insert'
            ? items.every((item) => item.org_id === ORG_A)
            : q.eqFilters.some((f) => f.col === 'org_id' && f.val === ORG_A),
          true
        );
      }

      const seedB = await requestJson(server, 'POST', '/servicios/seed', { headers: { ...AUTH_MULTI, 'x-org-id': ORG_B } });
      assert.equal(seedB.status, 200);
      assert.deepEqual([seedB.body.inserted, seedB.body.skipped], [22, 1]);
      assert.equal(dbState.servicios.find((s) => s.id === SRV_B1).precio, 500);
      assert.equal(dbState.servicios.filter((s) => s.org_id === ORG_A).length, 23);
      assert.equal(dbState.servicios.filter((s) => s.org_id === ORG_B).length, 23);
    });
  });
});

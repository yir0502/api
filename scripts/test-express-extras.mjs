import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';

process.env.SUPABASE_URL = 'http://127.0.0.1:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-service-role-key';
process.env.SUPABASE_ANON_KEY = 'dummy-anon-key';

const supabaseMod = await import('../dist/lib/supabase.js');
const serviciosRouteMod = await import('../dist/routes/servicios.js');
const rastreoRouteMod = await import('../dist/routes/rastreo.js');
const extrasSvcMod = await import('../dist/services/servicios-extras.service.js');
const errorMod = await import('../dist/lib/error.js');

const supabaseAdmin = supabaseMod.supabaseAdmin ?? supabaseMod.default.supabaseAdmin;
const supabaseAnon = supabaseMod.supabaseAnon ?? supabaseMod.default.supabaseAnon;
const serviciosRouter = serviciosRouteMod.default?.default ?? serviciosRouteMod.default;
const rastreoRouter = rastreoRouteMod.default?.default ?? rastreoRouteMod.default;
const globalErrorHandler = errorMod.globalErrorHandler ?? errorMod.default.globalErrorHandler;
const extraerKilosDeDescripcion =
  extrasSvcMod.extraerKilosDeDescripcion ?? extrasSvcMod.default.extraerKilosDeDescripcion;
const reconciliarDescripcionConExtras =
  extrasSvcMod.reconciliarDescripcionConExtras ?? extrasSvcMod.default.reconciliarDescripcionConExtras;

const ORG_A = 'aaaa0000-0000-4000-8000-000000000001';
const ORG_B = 'bbbb0000-0000-4000-8000-000000000002';
const USER_A = { id: 'user-a', email: 'a@nanoclean.local' };
const AUTH_A = { authorization: 'Bearer tok-a' };

const db = {
  servicios: [],
  reglas: [],
  extras: [],
  pedidos: [],
  evidencias: [],
  membresias: [{ user_id: USER_A.id, org_id: ORG_A }],
};

const clone = (v) => (v === undefined ? undefined : structuredClone(v));

function getTable(name) {
  if (name === 'servicios') return db.servicios;
  if (name === 'servicio_express_reglas') return db.reglas;
  if (name === 'servicios_extras') return db.extras;
  if (name === 'pedidos') return db.pedidos;
  if (name === 'pedido_evidencias') return db.evidencias;
  if (name === 'organizacion_miembros') return db.membresias;
  return [];
}

function createBuilder(tableName) {
  const s = {
    table: tableName,
    op: 'select',
    eqs: [],
    ilikes: [],
    orders: [],
    lim: null,
    payload: null,
    upsertOpts: null,
  };

  function run(mode) {
    const src = getTable(s.table);
    const matches = (row) =>
      s.eqs.every((f) => String(row[f.col] ?? '').toLowerCase() === String(f.val ?? '').toLowerCase()) &&
      s.ilikes.every((f) => String(row[f.col] ?? '').toLowerCase() === String(f.val ?? '').toLowerCase());

    if (s.op === 'insert') {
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

    if (s.op === 'upsert') {
      const items = Array.isArray(s.payload) ? s.payload : [s.payload];
      const now = new Date().toISOString();
      const res = [];
      for (const raw of items) {
        const it = clone(raw);
        const idx = src.findIndex((r) => r.org_id === it.org_id && r.categoria === it.categoria);
        if (idx >= 0) {
          src[idx] = { ...src[idx], ...it, updated_at: now };
          res.push(clone(src[idx]));
        } else {
          const row = { id: crypto.randomUUID(), created_at: now, updated_at: now, ...it };
          src.push(row);
          res.push(clone(row));
        }
      }
      return { data: res, error: null };
    }

    if (s.op === 'update') {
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

    if (s.op === 'delete') {
      const del = [];
      const keep = [];
      for (const r of src) (matches(r) ? del : keep).push(r);
      src.splice(0, src.length, ...keep);
      return { data: clone(del), error: null };
    }

    let rows = src.filter(matches).map(clone);
    if (s.lim !== null) rows = rows.slice(0, s.lim);
    if (mode === 'single') {
      return rows[0] ? { data: rows[0], error: null } : { data: null, error: { code: 'PGRST116' } };
    }
    if (mode === 'maybeSingle') return { data: rows[0] ?? null, error: null };
    return { data: rows, error: null };
  }

  const b = {
    select() { return b; },
    eq(col, val) { s.eqs.push({ col, val }); return b; },
    ilike(col, val) { s.ilikes.push({ col, val }); return b; },
    or() { return b; },
    order(col, opts) { s.orders.push({ col, opts }); return b; },
    limit(n) { s.lim = n; return b; },
    insert(p) { s.op = 'insert'; s.payload = p; return b; },
    upsert(p, opts) { s.op = 'upsert'; s.payload = p; s.upsertOpts = opts; return b; },
    update(p) { s.op = 'update'; s.payload = p; return b; },
    delete() { s.op = 'delete'; return b; },
    single() { return Promise.resolve(run('single')); },
    maybeSingle() { return Promise.resolve(run('maybeSingle')); },
    then(onFulfilled, onRejected) { return Promise.resolve(run('many')).then(onFulfilled, onRejected); },
  };
  return b;
}

function requestJson(server, method, urlPath, { headers = {}, body } = {}) {
  const addr = server.address();
  const raw = body !== undefined ? JSON.stringify(body) : null;
  const reqHeaders = raw
    ? { ...headers, 'content-type': 'application/json', 'content-length': Buffer.byteLength(raw) }
    : { ...headers };
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port: addr.port, path: urlPath, method, headers: reqHeaders },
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

describe('Reglas Express por categoria + Servicios Extra + Rastreo cliente', () => {
  let originalFrom, originalGetUser, server;
  const api = (m, p, o = {}) => requestJson(server, m, p, { headers: AUTH_A, ...o });

  before(async () => {
    originalFrom = supabaseAdmin.from;
    originalGetUser = supabaseAnon.auth.getUser;
    supabaseAdmin.from = (t) => createBuilder(t);
    supabaseAnon.auth.getUser = async (tok) =>
      tok === 'tok-a'
        ? { data: { user: USER_A }, error: null }
        : { data: { user: null }, error: { message: 'Invalid' } };

    const app = express();
    app.use(express.json());
    app.use('/servicios', serviciosRouter);
    app.use('/rastreo', rastreoRouter);
    app.use(globalErrorHandler);
    await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  });

  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    supabaseAdmin.from = originalFrom;
    supabaseAnon.auth.getUser = originalGetUser;
  });

  beforeEach(() => {
    db.servicios = [];
    db.reglas = [];
    db.extras = [];
    db.pedidos = [];
    db.evidencias = [];
  });

  it('extraerKilosDeDescripcion ignora minimo (min. 3 kg) y extras (+ Perlas 4 kg)', () => {
    assert.equal(extraerKilosDeDescripcion('2 kg Lavado normal (mín. 3 kg)'), 2);
    assert.equal(extraerKilosDeDescripcion('4 kg Lavado normal, + Perlas aromatizantes (4 kg)'), 4);
    assert.equal(extraerKilosDeDescripcion('10 Kg de ropa normal $150\n5 fundas $50\n+ Perlas (10 kg)'), 10);
    assert.equal(extraerKilosDeDescripcion('Cobija gruesa (King)'), 0);
  });

  it('reconciliarDescripcionConExtras preserva multilinea y comas sin duplicar', () => {
    const ext = { id: 'e1', nombre: 'Perlas aromatizantes', tipo_cobro: 'fijo', precio_unitario: 20, monto: 20 };
    const multi = reconciliarDescripcionConExtras('10 Kg ropa $150\n2 toallas $40', [], [ext]);
    assert.equal(multi, '10 Kg ropa $150\n2 toallas $40\n+ Perlas aromatizantes');
    assert.equal(reconciliarDescripcionConExtras(multi, [ext], []), '10 Kg ropa $150\n2 toallas $40');

    const comma = reconciliarDescripcionConExtras('4 kg Lavado normal', [], [ext]);
    assert.equal(comma, '4 kg Lavado normal, + Perlas aromatizantes');
    assert.equal(reconciliarDescripcionConExtras(comma, [ext], []), '4 kg Lavado normal');
  });

  it('resuelve Express por regla de categoria (por_kilo +$15, cobijas +$30) con excepciones por pieza', async () => {
    const putReglas = await api('PUT', '/servicios/express-reglas', {
      body: {
        reglas: [
          { categoria: 'por_kilo', activo: true, cargo_extra: 15 },
          { categoria: 'cobijas', activo: true, cargo_extra: 30 },
          { categoria: 'calzado', activo: false, cargo_extra: 0 },
        ],
      },
    });
    assert.equal(putReglas.status, 200);
    assert.equal(putReglas.body.find((r) => r.categoria === 'por_kilo').cargo_extra, 15);
    assert.equal(putReglas.body.find((r) => r.categoria === 'cobijas').cargo_extra, 30);

    await api('POST', '/servicios', {
      body: { nombre: 'Lavado normal', categoria: 'por_kilo', tipo_cobro: 'kg', precio: 22, minimo_kg: 3 },
    });
    await api('POST', '/servicios', {
      body: { nombre: 'Cobija ligera', variante: 'King', categoria: 'cobijas', tipo_cobro: 'pieza', precio: 100 },
    });
    await api('POST', '/servicios', {
      body: {
        nombre: 'Edredón pluma',
        variante: 'King',
        categoria: 'cobijas',
        tipo_cobro: 'pieza',
        precio: 150,
        express_modo: 'no_aplica',
      },
    });
    await api('POST', '/servicios', {
      body: {
        nombre: 'Tenis piel',
        variante: 'Adulto',
        categoria: 'calzado',
        tipo_cobro: 'par',
        precio: 110,
        express_modo: 'personalizado',
        express_cargo: 45,
      },
    });

    const list = await api('GET', '/servicios');
    assert.equal(list.status, 200);
    const byName = new Map(list.body.map((s) => [s.nombre, s]));
    assert.deepEqual([byName.get('Lavado normal').express_habilitado, byName.get('Lavado normal').express_extra], [true, 15]);
    assert.deepEqual([byName.get('Cobija ligera').express_habilitado, byName.get('Cobija ligera').express_extra], [true, 30]);
    assert.deepEqual([byName.get('Edredón pluma').express_habilitado, byName.get('Edredón pluma').express_extra], [false, 0]);
    assert.deepEqual([byName.get('Tenis piel').express_habilitado, byName.get('Tenis piel').express_extra], [true, 45]);
  });

  it('CRUD de extras + cliente activa/desactiva en rastreo respetando etapa_limite_cliente y direccion de entrega', async () => {
    const seeded = await api('POST', '/servicios/extras/seed');
    assert.equal(seeded.status, 200);
    assert.equal(seeded.body.inserted, 3);
    const perlas = seeded.body.extras.find((e) => e.nombre === 'Perlas aromatizantes');
    const domicilio = seeded.body.extras.find((e) => e.nombre === 'Servicio a domicilio (Entrega)');
    const recoleccion = seeded.body.extras.find((e) => e.nombre === 'Recolección a domicilio');
    assert.ok(perlas && domicilio && recoleccion);
    assert.equal(perlas.disponible_cliente, true);
    assert.equal(perlas.etapa_limite_cliente, 'recibido');
    assert.equal(domicilio.disponible_cliente, true);
    assert.equal(domicilio.etapa_limite_cliente, 'listo');
    assert.equal(domicilio.requiere_direccion, true);
    assert.equal(recoleccion.disponible_cliente, false);
    const perlasId = perlas.id;

    const extraKg = await api('POST', '/servicios/extras', {
      body: {
        nombre: 'Suavizante premium',
        tipo_cobro: 'kg',
        precio: 5,
        activo: true,
        disponible_cliente: true,
      },
    });
    assert.equal(extraKg.status, 201);
    const extraInterno = await api('POST', '/servicios/extras', {
      body: {
        nombre: 'Desmanchado industrial',
        tipo_cobro: 'fijo',
        precio: 40,
        activo: true,
        disponible_cliente: false,
      },
    });
    assert.equal(extraInterno.status, 201);

    // Validacion 400 en query booleana invalida
    assert.equal((await api('GET', '/servicios/extras?activo=invalido')).status, 400);

    // Pedido en estado 'recibido', ya pagado parcialmente ($50 pagados de $100 -> saldo $50), 4 kg
    db.pedidos.push({
      id: 'ped-rec',
      org_id: ORG_A,
      folio: 'LAV-PER1',
      estado: 'recibido',
      descripcion: '4 kg Lavado normal',
      monto_total: 100,
      saldo_pendiente: 50,
      descuento_aplicado: 0,
      promo_canjeada: false,
      kilos_base: 4,
      direccion_entrega: null,
      extras_aplicados: [],
      clientes: { id: 'c1', nombre: 'Laura Perez', direccion: null, apto_promociones: false, monedero: 0, contador_servicios: 0 },
    });

    const det1 = await requestJson(server, 'GET', `/rastreo/${ORG_A}/LAV-PER1`);
    assert.equal(det1.status, 200);
    assert.equal(det1.body.puede_editar_extras, true);
    assert.equal(det1.body.extras_disponibles.length, 3); // Perlas + Servicio a domicilio + Suavizante (no Desmanchado ni Recoleccion)

    // Bloquea intento de cliente por activar un extra interno (disponible_cliente = false)
    const blockInternal = await requestJson(server, 'POST', `/rastreo/${ORG_A}/LAV-PER1/extras`, {
      body: { extra_id: extraInterno.body.id, habilitado: true },
    });
    assert.equal(blockInternal.status, 404);

    // Cliente activa Perlas aromatizantes (+$20 fijo) -> total $120, saldo $70 (mantiene $50 pagados)
    const addPerlas = await requestJson(server, 'POST', `/rastreo/${ORG_A}/LAV-PER1/extras`, {
      body: { extra_id: perlasId, habilitado: true },
    });
    assert.equal(addPerlas.status, 200);
    assert.equal(addPerlas.body.detalle.total, 120);
    assert.equal(addPerlas.body.detalle.pendiente, 70);
    assert.equal(addPerlas.body.detalle.descripcion, '4 kg Lavado normal, + Perlas aromatizantes');

    // Cliente activa Suavizante premium ($5/kg * 4 kg = +$20) -> total $140, saldo $90
    const addKg = await requestJson(server, 'POST', `/rastreo/${ORG_A}/LAV-PER1/extras`, {
      body: { extra_id: extraKg.body.id, habilitado: true },
    });
    assert.equal(addKg.status, 200);
    assert.equal(addKg.body.detalle.total, 140);
    assert.equal(addKg.body.detalle.pendiente, 90);

    // Cliente desactiva Perlas antes de lavando -> total $120, saldo $70
    const remPerlas = await requestJson(server, 'POST', `/rastreo/${ORG_A}/LAV-PER1/extras`, {
      body: { extra_id: perlasId, habilitado: false },
    });
    assert.equal(remPerlas.status, 200);
    assert.equal(remPerlas.body.detalle.total, 120);
    assert.equal(remPerlas.body.detalle.pendiente, 70);
    assert.equal(remPerlas.body.detalle.extras_aplicados.length, 1);

    // El pedido pasa a 'lavando' -> Perlas se bloquea (409), pero Servicio a domicilio (etapa_limite = listo) sigue disponible!
    db.pedidos[0].estado = 'lavando';
    const detLavando = await requestJson(server, 'GET', `/rastreo/${ORG_A}/LAV-PER1`);
    assert.equal(detLavando.body.puede_editar_extras, true);
    assert.equal(detLavando.body.extras_disponibles.find((e) => e.id === perlasId).puede_editar, false);
    assert.equal(detLavando.body.extras_disponibles.find((e) => e.id === domicilio.id).puede_editar, true);

    const blocked = await requestJson(server, 'POST', `/rastreo/${ORG_A}/LAV-PER1/extras`, {
      body: { extra_id: perlasId, habilitado: true },
    });
    assert.equal(blocked.status, 409);

    // El pedido pasa a 'listo' -> Servicio a domicilio exige direccion (400 si falta), luego acepta y cobra +$25
    db.pedidos[0].estado = 'listo';
    const sinDir = await requestJson(server, 'POST', `/rastreo/${ORG_A}/LAV-PER1/extras`, {
      body: { extra_id: domicilio.id, habilitado: true },
    });
    assert.equal(sinDir.status, 400);

    const conDir = await requestJson(server, 'POST', `/rastreo/${ORG_A}/LAV-PER1/extras`, {
      body: { extra_id: domicilio.id, habilitado: true, direccion_entrega: 'Av. Reforma 123, portón azul' },
    });
    assert.equal(conDir.status, 200);
    assert.equal(conDir.body.detalle.total, 145);
    assert.equal(conDir.body.detalle.pendiente, 95);
    assert.equal(conDir.body.detalle.direccion_entrega, 'Av. Reforma 123, portón azul');

    // Actualizar solo direccion no cobra doble
    const updDir = await requestJson(server, 'POST', `/rastreo/${ORG_A}/LAV-PER1/extras`, {
      body: { extra_id: domicilio.id, habilitado: true, direccion_entrega: 'Av. Reforma 123 Int. 4' },
    });
    assert.equal(updDir.status, 200);
    assert.equal(updDir.body.detalle.total, 145);
    assert.equal(updDir.body.detalle.direccion_entrega, 'Av. Reforma 123 Int. 4');

    // Una vez 'entregado', tambien Servicio a domicilio queda bloqueado (409)
    db.pedidos[0].estado = 'entregado';
    const blockedEntregado = await requestJson(server, 'POST', `/rastreo/${ORG_A}/LAV-PER1/extras`, {
      body: { extra_id: domicilio.id, habilitado: false },
    });
    assert.equal(blockedEntregado.status, 409);
  });
});

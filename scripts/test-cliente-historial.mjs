import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://127.0.0.1:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-service-role-key';
process.env.SUPABASE_ANON_KEY = 'dummy-anon-key';

const supabaseMod = await import('../dist/lib/supabase.js');
const lealtadMod = await import('../dist/services/lealtad.service.js');
const clientesMod = await import('../dist/services/clientes.service.js');

const supabaseAdmin = supabaseMod.supabaseAdmin ?? supabaseMod.default.supabaseAdmin;
const LealtadService = lealtadMod.LealtadService ?? lealtadMod.default.LealtadService;
const ClientesService = clientesMod.ClientesService ?? clientesMod.default.ClientesService;
const PedidosService = (await import('../dist/services/pedidos.service.js')).PedidosService;

const ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const dbState = {
  clientes: [],
  pedidos: [],
  evidencias: [],
  movimientos: [],
  simularFaltaColumnasLealtad: false,
  selectsPedidos: [],
};

  function createBuilder(tableName) {
  const s = {
    table: tableName,
    selectCols: '',
    eqFilters: [],
    inFilters: [],
    orders: [],
    rangeFrom: null,
    rangeTo: null,
    updatePatch: null,
  };

  function runQuery(singleMode) {
    if (s.table === 'pedidos' && !s.updatePatch) {
      s.selectCols && dbState.selectsPedidos.push(s.selectCols);
      if (
        dbState.simularFaltaColumnasLealtad &&
        (s.selectCols.includes('monedero_ganado') || s.selectCols.includes('fecha_promo_canjeada'))
      ) {
        return {
          data: null,
          error: { code: '42703', message: 'column pedidos.monedero_ganado does not exist' },
        };
      }
    }

    const sources = {
      clientes: dbState.clientes,
      pedidos: dbState.pedidos,
      pedido_evidencias: dbState.evidencias,
      movimientos: dbState.movimientos,
    };

    const list = sources[s.table] ?? [];
    let rows = list.filter((row) => {
      if (s.eqFilters.some((f) => row[f.col] !== f.val)) return false;
      if (s.inFilters.some((f) => !f.values.includes(row[f.col]))) return false;
      return true;
    });

    if (s.updatePatch) {
      for (const row of rows) {
        Object.assign(row, s.updatePatch);
      }
      const clonedUpd = rows.map((r) => ({ ...r }));
      if (singleMode === 'single') {
        return { data: clonedUpd[0] ?? null, error: clonedUpd[0] ? null : { code: 'PGRST116', message: '0 rows' } };
      }
      return { data: clonedUpd, error: null };
    }

    if (s.orders.length > 0) {
      rows = [...rows].sort((a, b) => {
        for (const ord of s.orders) {
          const av = a[ord.col] ?? '';
          const bv = b[ord.col] ?? '';
          if (av !== bv) return ord.ascending ? (av < bv ? -1 : 1) : (av < bv ? 1 : -1);
        }
        return 0;
      });
    }

    if (s.rangeFrom !== null && s.rangeTo !== null) {
      rows = rows.slice(s.rangeFrom, s.rangeTo + 1);
    }

    const cloned = rows.map((r) => ({ ...r }));
    if (singleMode === 'single') {
      if (!cloned[0]) return { data: null, error: { code: 'PGRST116', message: '0 rows' } };
      return { data: cloned[0], error: null };
    }
    if (singleMode === 'maybeSingle') {
      return { data: cloned[0] ?? null, error: null };
    }
    return { data: cloned, error: null };
  }

  const builder = {
    select(cols) {
      s.selectCols = String(cols || '');
      return builder;
    },
    update(patch) {
      s.updatePatch = { ...patch };
      return builder;
    },
    eq(col, val) {
      s.eqFilters.push({ col, val });
      return builder;
    },
    in(col, values) {
      s.inFilters.push({ col, values: [...values] });
      return builder;
    },
    ilike(col, val) {
      const needle = String(val || '').toLowerCase();
      s.eqFilters.push({ col, val: val }); // overridden below via custom filter check if needed
      s.eqFilters.pop();
      const prevFilter = builder._ilike;
      builder._ilike = [...(prevFilter || []), { col, needle }];
      return builder;
    },
    order(col, opts) {
      s.orders.push({ col, ascending: opts?.ascending ?? true });
      return builder;
    },
    range(from, to) {
      s.rangeFrom = from;
      s.rangeTo = to;
      return builder;
    },
    single() {
      return Promise.resolve(runQuery('single'));
    },
    maybeSingle() {
      return Promise.resolve(runQuery('maybeSingle'));
    },
    then(onFulfilled, onRejected) {
      return Promise.resolve(runQuery('many')).then(onFulfilled, onRejected);
    },
  };

  const origRun = runQuery;
  runQuery = (singleMode) => {
    if (builder._ilike?.length) {
      const sources = { clientes: dbState.clientes, pedidos: dbState.pedidos };
      const list = sources[s.table] ?? [];
      // Temporarily filter eq + ilike
      const matched = list.filter((row) => {
        if (s.eqFilters.some((f) => String(row[f.col] ?? '').toLowerCase() !== String(f.val ?? '').toLowerCase())) return false;
        if (builder._ilike.some((f) => String(row[f.col] ?? '').toLowerCase() !== f.needle)) return false;
        return true;
      });
      if (s.updatePatch) {
        matched.forEach((r) => Object.assign(r, s.updatePatch));
      }
      return { data: singleMode === 'maybeSingle' ? (matched[0] ? { ...matched[0] } : null) : matched.map((r) => ({ ...r })), error: null };
    }
    return origRun(singleMode);
  };

  return builder;
}

supabaseAdmin.from = (table) => createBuilder(table);

describe('LealtadService.reconstruirLealtadHistorial y ClientesService.obtenerHistorialCliente', () => {
  beforeEach(() => {
    dbState.clientes = [];
    dbState.pedidos = [];
    dbState.evidencias = [];
    dbState.movimientos = [];
    dbState.simularFaltaColumnasLealtad = false;
    dbState.selectsPedidos = [];
  });

  it('reconstruye ciclo 10/10/10/20, tope $50, canje intermedio, cancelados y campos exactos', () => {
    const pedidos = [
      { id: 'p1', estado: 'entregado', puntos_generados: true, descuento_aplicado: 0, created_at: '2026-10-01T10:00:00Z', fecha_entregado: '2026-10-02T10:00:00Z' },
      { id: 'p2', estado: 'entregado', puntos_generados: true, descuento_aplicado: 0, created_at: '2026-10-05T10:00:00Z', fecha_entregado: '2026-10-06T10:00:00Z' },
      { id: 'p3', estado: 'cancelado', puntos_generados: false, descuento_aplicado: 0, created_at: '2026-10-07T10:00:00Z', fecha_entregado: null },
      { id: 'p4', estado: 'entregado', puntos_generados: true, descuento_aplicado: 0, created_at: '2026-10-10T10:00:00Z', fecha_entregado: '2026-10-11T10:00:00Z' },
      // 4to servicio del ciclo (+20) => llega a 50
      { id: 'p5', estado: 'entregado', puntos_generados: true, descuento_aplicado: 0, created_at: '2026-10-15T10:00:00Z', fecha_entregado: '2026-10-16T10:00:00Z' },
      // En tope $50 sin canjear => gana 0 y tope_alcanzado=true
      { id: 'p6', estado: 'entregado', puntos_generados: true, descuento_aplicado: 0, created_at: '2026-10-20T10:00:00Z', fecha_entregado: '2026-10-21T10:00:00Z' },
      // Canjea $50 y gana valor exacto guardado en BD
      {
        id: 'p7',
        estado: 'entregado',
        puntos_generados: true,
        descuento_aplicado: 50,
        promo_canjeada: true,
        monedero_ganado: 10,
        fecha_promo_canjeada: '2026-11-01T15:30:00Z',
        created_at: '2026-11-01T12:00:00Z',
        fecha_entregado: '2026-11-02T18:00:00Z',
      },
    ];

    const map = LealtadService.reconstruirLealtadHistorial(pedidos, true);

    assert.equal(map.get('p1').monedero_ganado, 10);
    assert.equal(map.get('p1').monedero_ganado_exacto, false);
    assert.equal(map.get('p2').monedero_ganado, 10);
    assert.equal(map.get('p3').monedero_ganado, 0);
    assert.equal(map.get('p3').monedero_ganado_exacto, true);
    assert.equal(map.get('p4').monedero_ganado, 10);
    assert.equal(map.get('p5').monedero_ganado, 20);
    assert.equal(map.get('p6').monedero_ganado, 0);
    assert.equal(map.get('p6').tope_alcanzado, true);
    assert.equal(map.get('p7').descuento_aplicado, 50);
    assert.equal(map.get('p7').promo_canjeada, true);
    assert.equal(map.get('p7').fecha_promo_canjeada, '2026-11-01T15:30:00Z');
    assert.equal(map.get('p7').fecha_promo_exacta, true);
    assert.equal(map.get('p7').monedero_ganado, 10);
    assert.equal(map.get('p7').monedero_ganado_exacto, true);
  });

  it('devuelve expediente completo con evidencias, movimientos y fallback si faltan columnas nuevas en BD', async () => {
    const cliId = 'cli-1';
    dbState.clientes = [
      {
        id: cliId,
        org_id: ORG_A,
        nombre: 'Evelia Test',
        telefono: '2221112233',
        apto_promociones: true,
        monedero: 20,
        contador_servicios: 2,
      },
    ];
    dbState.pedidos = [
      {
        id: 'ped-2',
        org_id: ORG_A,
        cliente_id: cliId,
        folio: 'LAV-0002',
        descripcion: 'Edredón mat',
        estado: 'entregado',
        monto_total: 150,
        saldo_pendiente: 0,
        descuento_aplicado: 10,
        promo_canjeada: true,
        puntos_generados: true,
        fecha_entrega_estimada: '2026-12-05',
        fecha_entregado: '2026-12-05T19:00:00Z',
        created_at: '2026-12-04T15:00:00Z',
        sucursal_id: 'suc-1',
        sucursales: { nombre: 'Matriz' },
      },
      {
        id: 'ped-1',
        org_id: ORG_A,
        cliente_id: cliId,
        folio: 'LAV-0001',
        descripcion: '5kg ropa',
        estado: 'entregado',
        monto_total: 100,
        saldo_pendiente: 20,
        descuento_aplicado: 0,
        promo_canjeada: false,
        puntos_generados: true,
        fecha_entrega_estimada: '2026-11-20',
        fecha_entregado: '2026-11-20T18:00:00Z',
        created_at: '2026-11-19T12:00:00Z',
        sucursal_id: 'suc-1',
        sucursales: { nombre: 'Matriz' },
      },
    ];
    dbState.evidencias = [
      { id: 'ev-1', pedido_id: 'ped-2', url: 'https://img/1.webp', tipo: 'ingreso', nota: 'Inicial', created_at: '2026-12-04T15:05:00Z' },
    ];
    dbState.movimientos = [
      { id: 'mov-1', org_id: ORG_A, pedido_id: 'ped-2', tipo: 'ingreso', monto: 140, fecha: '2026-12-05', metodo_pago: 'efectivo', nota: 'Liquidacion', categorias: { nombre: 'Lavandería' } },
      { id: 'mov-2', org_id: ORG_A, pedido_id: 'ped-1', tipo: 'ingreso', monto: 80, fecha: '2026-11-19', metodo_pago: 'transferencia', nota: 'Anticipo', categorias: { nombre: 'Lavandería' } },
    ];
    dbState.simularFaltaColumnasLealtad = true;

    const hist = await ClientesService.obtenerHistorialCliente(cliId, ORG_A);

    assert.equal(dbState.selectsPedidos.length, 2); // Primer intento con columnas nuevas + fallback sin ellas
    assert.equal(hist.cliente.nombre, 'Evelia Test');
    assert.equal(hist.resumen.total_pedidos, 2);
    assert.equal(hist.resumen.pedidos_entregados, 2);
    assert.equal(hist.resumen.total_facturado, 250);
    assert.equal(hist.resumen.total_cobrado, 220);
    assert.equal(hist.resumen.saldo_pendiente_total, 20);
    assert.equal(hist.resumen.total_descuentos_gastados, 10);
    assert.equal(hist.resumen.canjes_realizados, 1);
    assert.equal(hist.resumen.total_monedero_acumulado, 10); // ped-1 (+10), ped-2 canjeado (+0)
    assert.equal(hist.resumen.total_fotos, 1);
    assert.equal(hist.pedidos[0].folio, 'LAV-0002');
    assert.equal(hist.pedidos[0].evidencias.length, 1);
    assert.equal(hist.pedidos[0].movimientos[0].categoria_nombre, 'Lavandería');
    assert.equal(hist.pedidos[0].fecha_promo_exacta, false);
  });

  it('responde 404 si el cliente pertenece a otra organizacion o no existe', async () => {
    dbState.clientes = [{ id: 'cli-b', org_id: ORG_B, nombre: 'Otro', telefono: '2229998877' }];
    await assert.rejects(
      () => ClientesService.obtenerHistorialCliente('cli-b', ORG_A),
      (err) => err?.status === 404
    );
  });

  it('calcularServiciosEnCiclo maneja correctamente tope $50 y modulos de 4 con saldo', () => {
    assert.equal(LealtadService.calcularServiciosEnCiclo(50, 4), 4);
    assert.equal(LealtadService.calcularServiciosEnCiclo(50, 8), 4);
    assert.equal(LealtadService.calcularServiciosEnCiclo(30, 8), 3);
    assert.equal(LealtadService.calcularServiciosEnCiclo(0, 0), 0);
    assert.equal(LealtadService.calcularServiciosEnCiclo(10, 1), 1);
  });

  it('caso Rafael: 4 servicios -> $50 (4/4) -> canje $50 en LAV-6LS5 (0/0 y sin cashback al entregar) -> LAV-T496 ($10 y 1/4)', async () => {
    const cliId = '9126a558-1fb0-414d-8264-a8ca2f09133c';
    dbState.clientes = [
      {
        id: cliId,
        org_id: ORG_A,
        nombre: 'Rafael',
        telefono: '7471654166',
        apto_promociones: true,
        monedero: 0,
        contador_servicios: 0,
      },
    ];
    dbState.pedidos = [
      { id: 'r1', org_id: ORG_A, cliente_id: cliId, folio: 'LAV-ESU7', estado: 'recibido', monto_total: 180, saldo_pendiente: 180, descuento_aplicado: 0, promo_canjeada: false, puntos_generados: false },
      { id: 'r2', org_id: ORG_A, cliente_id: cliId, folio: 'LAV-LGL5', estado: 'recibido', monto_total: 330, saldo_pendiente: 330, descuento_aplicado: 0, promo_canjeada: false, puntos_generados: false },
      { id: 'r3', org_id: ORG_A, cliente_id: cliId, folio: 'LAV-57HK', estado: 'recibido', monto_total: 565, saldo_pendiente: 565, descuento_aplicado: 0, promo_canjeada: false, puntos_generados: false },
      { id: 'r4', org_id: ORG_A, cliente_id: cliId, folio: 'LAV-Z253', estado: 'recibido', monto_total: 260, saldo_pendiente: 260, descuento_aplicado: 0, promo_canjeada: false, puntos_generados: false },
      { id: 'r5', org_id: ORG_A, cliente_id: cliId, folio: 'LAV-6LS5', estado: 'lavando', monto_total: 265, saldo_pendiente: 265, descuento_aplicado: 0, promo_canjeada: false, puntos_generados: false },
      { id: 'r6', org_id: ORG_A, cliente_id: cliId, folio: 'LAV-T496', estado: 'lavando', monto_total: 420, saldo_pendiente: 420, descuento_aplicado: 0, promo_canjeada: false, puntos_generados: false },
    ];

    for (const pedId of ['r1', 'r2', 'r3', 'r4']) {
      await PedidosService.actualizarPedido(pedId, ORG_A, { estado: 'entregado' });
    }
    assert.equal(dbState.clientes[0].monedero, 50);
    assert.equal(dbState.clientes[0].contador_servicios, 4);

    // Canjear $50 en LAV-6LS5 => monedero=0 y contador=0
    await LealtadService.canjearMonederoEnPedido(ORG_A, 'LAV-6LS5');
    assert.equal(dbState.clientes[0].monedero, 0);
    assert.equal(dbState.clientes[0].contador_servicios, 0);

    // Entregar LAV-6LS5 (canjeado) => NO genera cashback y conserva 0/0
    await PedidosService.actualizarPedido('r5', ORG_A, { estado: 'entregado' });
    assert.equal(dbState.clientes[0].monedero, 0);
    assert.equal(dbState.clientes[0].contador_servicios, 0);
    assert.equal(dbState.pedidos.find((p) => p.id === 'r5').puntos_generados, false);

    // Entregar LAV-T496 => suma exactamente $10 y contador=1 (1/4)
    await PedidosService.actualizarPedido('r6', ORG_A, { estado: 'entregado' });
    assert.equal(dbState.clientes[0].monedero, 10);
    assert.equal(dbState.clientes[0].contador_servicios, 1);
    assert.equal(dbState.pedidos.find((p) => p.id === 'r6').monedero_ganado, 10);
  });
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const root = process.cwd();
const mockBackendUrl = 'https://backend.mock.invalid';
const mockToken = 'test-access-token';
const mockAnonKey = 'test-anon-key';

function loadTypeScriptModule(relativePath, fetchImpl, cache = new Map()) {
  const filePath = path.resolve(root, relativePath);
  if (cache.has(filePath)) return cache.get(filePath).exports;

  const source = readFileSync(filePath, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: filePath,
  });
  const loadedModule = { exports: {} };
  cache.set(filePath, loadedModule);

  const requireModule = (specifier) => {
    if (specifier === '@/lib/backendApi') {
      return {
        requestBackend: async (requestPath, init = {}) => {
          const headers = new Headers(init.headers);
          headers.set('apikey', mockAnonKey);
          headers.set('Authorization', `Bearer ${mockToken}`);
          const response = await fetchImpl(
            `${mockBackendUrl}/functions/v1/erp-api?path=${encodeURIComponent(requestPath)}`,
            { ...init, headers }
          );
          if (!response.ok) {
            const body = await response.json().catch(() => null);
            throw new Error(body?.detail || `Backend request failed (${response.status})`);
          }
          return response;
        },
      };
    }

    if (specifier === '@/api/warehouse') {
      return {
        getCategories: async () => ({ ok: true, data: [] }),
        getOnHand: async () => ({ ok: true, data: [] }),
        getProducts: async () => ({ ok: true, data: [] }),
      };
    }

    if (!specifier.startsWith('@/') && !specifier.startsWith('./') && !specifier.startsWith('../')) {
      throw new Error(`Unexpected dependency in stock mock test: ${specifier}`);
    }

    const dependencyPath = specifier.startsWith('@/') 
      ? path.resolve(root, 'src', `${specifier.slice(2)}.ts`)
      : path.resolve(path.dirname(filePath), `${specifier}.ts`);
    return loadTypeScriptModule(path.relative(root, dependencyPath), fetchImpl, cache);
  };

  vm.runInNewContext(outputText, {
    AbortController,
    Headers,
    Response,
    clearTimeout,
    console: { error() {}, log() {}, warn() {} },
    exports: loadedModule.exports,
    fetch: fetchImpl,
    module: loadedModule,
    require: requireModule,
    setTimeout,
    URL,
  }, { filename: filePath });

  return loadedModule.exports;
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('stock movement client sends authenticated requests and validates ledger IDs', async () => {
  const requests = [];
  const fetchMock = async (url, init) => {
    requests.push({ url: String(url), init });
    return jsonResponse({ ledger_entry_ids: ['mock-ledger-1'] });
  };
  const { postStockMovement } = loadTypeScriptModule(
    'src/api/stockMovement.ts',
    fetchMock
  );

  const result = await postStockMovement({
    kind: 'IN',
    productId: 'fixture-product',
    quantity: 3,
    warehouseId: 'fixture-warehouse',
  });

  assert.deepEqual(result, ['mock-ledger-1']);
  assert.equal(requests.length, 1);
  assert.equal(
    requests[0].url,
    `${mockBackendUrl}/functions/v1/erp-api?path=${encodeURIComponent('/api/stock-movements')}`
  );
  assert.equal(new Headers(requests[0].init.headers).get('apikey'), mockAnonKey);
  assert.equal(new Headers(requests[0].init.headers).get('Authorization'), `Bearer ${mockToken}`);
  assert.deepEqual(JSON.parse(requests[0].init.body), {
    kind: 'IN',
    productId: 'fixture-product',
    quantity: 3,
    warehouseId: 'fixture-warehouse',
  });
});

test('stock movement client rejects malformed success responses and backend errors', async (t) => {
  await t.test('rejects empty ledger IDs', async () => {
    const { postStockMovement } = loadTypeScriptModule(
      'src/api/stockMovement.ts',
      async () => jsonResponse({ ledger_entry_ids: [] })
    );

    await assert.rejects(
      postStockMovement({
        kind: 'OUT',
        productId: 'fixture-product',
        quantity: 1,
        warehouseId: 'fixture-warehouse',
      }),
      /invalid stock movement response/
    );
  });

  await t.test('surfaces backend authorization errors', async () => {
    const { postStockMovement } = loadTypeScriptModule(
      'src/api/stockMovement.ts',
      async () => jsonResponse({ detail: 'Stock posting is not authorized' }, 403)
    );

    await assert.rejects(
      postStockMovement({
        kind: 'OUT',
        productId: 'fixture-product',
        quantity: 1,
        warehouseId: 'fixture-warehouse',
      }),
      /Stock posting is not authorized/
    );
  });
});

test('legacy warehouse posting maps all movement kinds to the mock backend', async () => {
  const requests = [];
  const fetchMock = async (url, init) => {
    const movement = JSON.parse(init.body);
    requests.push({ url: String(url), init, movement });
    const ids = movement.kind === 'TRANSFER'
      ? ['mock-transfer-out', 'mock-transfer-in']
      : ['mock-ledger-entry'];
    return jsonResponse({ ledger_entry_ids: ids });
  };
  const { postWarehouseMovementToLedger } = loadTypeScriptModule(
    'src/core/stock-ledger/postingApi.ts',
    fetchMock
  );
  const movements = [
    { kind: 'IN', line: { quantity: 3 }, warehouseId: 'WH-IN' },
    { kind: 'OUT', line: { quantity: 2 }, warehouseId: 'WH-OUT' },
    { kind: 'OIL_OUT', line: { quantity: 1 }, warehouseId: 'WH-OIL' },
    {
      kind: 'TRANSFER',
      line: { quantity: 4 },
      fromWarehouseId: 'WH-FROM',
      toWarehouseId: 'WH-TO',
    },
    { kind: 'ADJUSTMENT', line: { quantity: -2 }, warehouseId: 'WH-COUNT' },
  ];

  for (const [index, movement] of movements.entries()) {
    const posted = await postWarehouseMovementToLedger({
      kind: movement.kind,
      lines: [{ productId: 'fixture-product', lineId: `line-${index}`, ...movement.line }],
      warehouseId: movement.warehouseId,
      fromWarehouseId: movement.fromWarehouseId,
      toWarehouseId: movement.toWarehouseId,
      reference: `TEST-${index}`,
      legacyTransactionId: `test-transaction-${index}`,
    });

    assert.equal(posted, true, `${movement.kind} should post through the mock backend`);
  }

  assert.equal(requests.length, movements.length);
  assert.ok(requests.every(({ url }) =>
    url === `${mockBackendUrl}/functions/v1/erp-api?path=${encodeURIComponent('/api/stock-movements')}`
  ));
  assert.deepEqual(requests.map(({ movement }) => movement.kind), [
    'IN',
    'OUT',
    'OIL_OUT',
    'TRANSFER',
    'ADJUSTMENT',
  ]);
  assert.equal(requests[0].movement.warehouseId, 'WH-IN');
  assert.equal(requests[1].movement.warehouseId, 'WH-OUT');
  assert.equal(requests[2].movement.warehouseId, 'WH-OIL');
  assert.equal(requests[3].movement.fromWarehouseId, 'WH-FROM');
  assert.equal(requests[3].movement.toWarehouseId, 'WH-TO');
  assert.equal(requests[4].movement.quantity, -2);
});

test('invalid warehouse product IDs fail before any backend request', async () => {
  let requestCount = 0;
  const { postWarehouseMovementToLedger } = loadTypeScriptModule(
    'src/core/stock-ledger/postingApi.ts',
    async () => {
      requestCount += 1;
      return jsonResponse({ ledger_entry_ids: ['unexpected'] });
    }
  );

  await assert.rejects(
    postWarehouseMovementToLedger({
      kind: 'IN',
      lines: [{ productId: '  ', quantity: 1 }],
      warehouseId: 'WH-1',
      reference: 'TEST',
      legacyTransactionId: 'test-invalid',
    }),
    /product_id/
  );
  assert.equal(requestCount, 0);
});

function weightedAverageIssueCost(ledger, quantity) {
  const onHandQuantity = ledger.reduce((sum, movement) => sum + movement.quantity, 0);
  const onHandValue = ledger.reduce(
    (sum, movement) => sum + movement.quantity * movement.unitCost,
    0
  );
  return quantity * (onHandValue / onHandQuantity);
}

function fifoIssueCost(lots, quantity) {
  let remaining = quantity;
  let cost = 0;
  for (const lot of lots) {
    const issued = Math.min(lot.quantity, remaining);
    lot.quantity -= issued;
    remaining -= issued;
    cost += issued * lot.unitCost;
    if (remaining === 0) break;
  }
  assert.equal(remaining, 0, 'FIFO fixture must contain enough stock');
  return cost;
}

function issueWeightedAverage(ledger, quantity) {
  const cost = weightedAverageIssueCost(ledger, quantity);
  ledger.push({ quantity: -quantity, unitCost: cost / quantity });
  return cost;
}

test('moving-average and FIFO issue costs differ for two received lots followed by an issue', () => {
  const valuationSql = readFileSync(
    path.resolve(root, 'supabase/migrations/016_valuation_views.sql'),
    'utf8'
  );
  assert.match(
    valuationSql,
    /SUM\(qty_delta \* COALESCE\(unit_cost, 0\)\) \/ SUM\(qty_delta\)/
  );

  const ledger = [
    { quantity: 10, unitCost: 100_000 },
    { quantity: 10, unitCost: 120_000 },
  ];
  const weightedAverageCost = issueWeightedAverage(ledger, 5);
  const fifoCost = fifoIssueCost([
    { quantity: 10, unitCost: 100_000 },
    { quantity: 10, unitCost: 120_000 },
  ], 5);

  assert.equal(weightedAverageCost, 550_000);
  assert.equal(fifoCost, 500_000);
});

test('later issue distinguishes moving average from FIFO after an intervening issue', () => {
  const ledger = [{ quantity: 10, unitCost: 100_000 }];
  const fifoLots = [{ quantity: 10, unitCost: 100_000 }];

  const firstWeightedAverageCost = issueWeightedAverage(ledger, 5);
  const firstFifoCost = fifoIssueCost(fifoLots, 5);
  ledger.push({ quantity: 10, unitCost: 120_000 });
  fifoLots.push({ quantity: 10, unitCost: 120_000 });
  const secondWeightedAverageCost = issueWeightedAverage(ledger, 10);
  const secondFifoCost = fifoIssueCost(fifoLots, 10);

  assert.equal(firstWeightedAverageCost, 500_000);
  assert.equal(firstFifoCost, 500_000);
  assert.ok(Math.abs(secondWeightedAverageCost - 1_133_333.3333333333) < 0.001);
  assert.equal(secondFifoCost, 1_100_000);
  assert.ok(
    Math.abs(
      firstWeightedAverageCost + secondWeightedAverageCost -
      firstFifoCost - secondFifoCost - 33_333.3333333333
    ) < 0.001
  );
});

test('stock-out and adjustment SQL contracts block negative on-hand', async () => {
  const stockSql = readFileSync(
    path.resolve(root, 'supabase/migrations/011_stock_ledger_hardening.sql'),
    'utf8'
  );
  const adjustmentGuardSql = readFileSync(
    path.resolve(root, 'supabase/migrations/041_prevent_negative_stock.sql'),
    'utf8'
  );
  assert.match(stockSql, /p_qty_delta < 0 AND NOT p_allow_negative/);
  assert.match(stockSql, /\(v_current \+ p_qty_delta\) < 0/);
  assert.match(stockSql, /RAISE EXCEPTION\s+'insufficient stock:/);
  assert.match(adjustmentGuardSql, /'ADJUSTMENT'/);
  assert.match(adjustmentGuardSql, /v_on_hand \+ NEW\.qty_delta < 0/);
  assert.equal(10 + (-10) < 0, false);
  assert.equal(10 + (-11) < 0, true);

  const { postStockMovement } = loadTypeScriptModule(
    'src/api/stockMovement.ts',
    async () => jsonResponse(
      { detail: 'Request conflicts with the current database state' },
      409
    )
  );

  await assert.rejects(
    postStockMovement({
      kind: 'OUT',
      productId: 'fixture-product',
      quantity: 15,
      warehouseId: 'fixture-warehouse',
    }),
    /Request conflicts with the current database state/
  );
});

test('inventory count writes an adjustment ledger entry that is covered by audit logging', () => {
  const countSql = readFileSync(
    path.resolve(root, 'supabase/migrations/037_secure_inventory_count_rpc.sql'),
    'utf8'
  );
  const auditSql = readFileSync(
    path.resolve(root, 'supabase/migrations/014_audit_and_low_stock.sql'),
    'utf8'
  );

  assert.match(countSql, /variance_qty <> 0/);
  assert.match(countSql, /public\.post_stock_movement\(/);
  assert.match(countSql, /'ADJUSTMENT'/);
  assert.match(countSql, /'inv-count:' \|\| p_session_id::TEXT/);
  assert.match(auditSql, /'stock_ledger'/);
  assert.match(auditSql, /AFTER INSERT OR UPDATE OR DELETE ON public\.%I/);
});

test('stock ledger audit metadata is populated by the authenticated API request', () => {
  const auditMigration = readFileSync(
    path.resolve(root, 'supabase/migrations/040_stock_ledger_device_audit.sql'),
    'utf8'
  );
  const edgeApi = readFileSync(
    path.resolve(root, 'supabase/functions/erp-api/index.ts'),
    'utf8'
  );

  assert.match(auditMigration, /ADD COLUMN IF NOT EXISTS user_id TEXT/);
  assert.match(auditMigration, /ADD COLUMN IF NOT EXISTS device_info JSONB/);
  assert.match(auditMigration, /NEW\.user_id := COALESCE/);
  assert.match(auditMigration, /NEW\.device_info := jsonb_build_object/);
  assert.match(edgeApi, /p_created_by: user\.msnv/);
  assert.match(edgeApi, /headers: deviceAuditHeaders\(request\)/);
  assert.match(edgeApi, /postedBy !== user\.msnv/);
  assert.match(edgeApi, /p_posted_by: postedBy/);
});

test('inventory approval API sends the current employee identifier', async () => {
  let request;
  const { applyVariance } = loadTypeScriptModule(
    'src/api/inventoryCount.ts',
    async (url, init) => {
      request = { url: String(url), init };
      return jsonResponse({ adjustedLines: 1 });
    }
  );

  const result = await applyVariance('count-session-1', '1118');

  assert.equal(result.ok, true);
  assert.equal(result.adjustedLines, 1);
  assert.equal(
    new URL(request.url).searchParams.get('path'),
    '/api/inventory-count/sessions/count-session-1/apply'
  );
  assert.deepEqual(JSON.parse(request.init.body), { postedBy: '1118' });
});

test('inventory count product options preserve ledger IDs and include uncatalogued stock', () => {
  const { mergeInventoryCountProducts } = loadTypeScriptModule(
    'src/api/inventoryCount.ts',
    async () => {
      throw new Error('product option merging does not make network requests');
    }
  );

  const options = mergeInventoryCountProducts(
    [
      { id: 'tool-1', ma_dao: 'SKU-1', ten_dao: 'Mũi khoan' },
      { id: 'tool-2', ma_dao: 'SKU-2', ten_dao: 'Dao phay' },
    ],
    [
      { product_id: 'SKU-1', quantity_on_hand: 10 },
      { product_id: 'SKU-3', quantity_on_hand: 4 },
      { product_id: 'orphan-42', quantity_on_hand: 3 },
    ],
    [
      { id: 'category-1', maLoai: 'SKU-1', tenLoai: 'Mũi khoan HSS', donVi: 'Cái' },
      { id: 'category-3', maLoai: 'SKU-3', tenLoai: 'Mũi khoan Carbide', donVi: 'Cái' },
    ]
  );

  const optionsById = Object.fromEntries(
    JSON.parse(JSON.stringify(options)).map(option => [option.id, option])
  );
  assert.deepEqual(optionsById, {
    'SKU-1': {
      id: 'SKU-1',
      name: 'Mũi khoan',
      sku: 'SKU-1',
      unit: 'Cái',
      categoryName: 'Mũi khoan HSS',
      systemQty: 10,
    },
    'orphan-42': {
      id: 'orphan-42',
      name: 'Sản phẩm chưa xác định - orphan-42',
      categoryName: null,
      systemQty: 3,
    },
    'SKU-3': {
      id: 'SKU-3',
      name: 'Mũi khoan Carbide',
      sku: 'SKU-3',
      unit: 'Cái',
      categoryName: 'Mũi khoan Carbide',
      systemQty: 4,
    },
    'SKU-2': {
      id: 'SKU-2',
      name: 'Dao phay',
      sku: 'SKU-2',
      categoryName: null,
      systemQty: 0,
    },
  });
});

test('maintenance mode blocks warehouse writes but allows reads and unrelated APIs', () => {
  const {
    isMaintenanceMode,
    shouldBlockForMaintenance,
  } = loadTypeScriptModule(
    'supabase/functions/erp-api/maintenance.ts',
    async () => {
      throw new Error('maintenance helpers do not make network requests');
    }
  );

  assert.equal(isMaintenanceMode('true'), true);
  assert.equal(isMaintenanceMode(' TRUE '), true);
  assert.equal(isMaintenanceMode('false'), false);
  assert.equal(isMaintenanceMode(undefined), false);

  assert.equal(
    shouldBlockForMaintenance(true, 'POST', '/api/stock-movements'),
    true
  );
  assert.equal(
    shouldBlockForMaintenance(true, 'POST', '/api/stock-documents/doc-1/workflow'),
    true
  );
  assert.equal(
    shouldBlockForMaintenance(true, 'POST', '/api/cancel-document'),
    true
  );
  assert.equal(
    shouldBlockForMaintenance(true, 'POST', '/api/inventory-count/sessions/count-1/apply'),
    true
  );
  assert.equal(
    shouldBlockForMaintenance(true, 'GET', '/api/stock-documents'),
    false
  );
  assert.equal(
    shouldBlockForMaintenance(true, 'POST', '/api/reports'),
    false
  );
  assert.equal(
    shouldBlockForMaintenance(false, 'POST', '/api/stock-movements'),
    false
  );
});

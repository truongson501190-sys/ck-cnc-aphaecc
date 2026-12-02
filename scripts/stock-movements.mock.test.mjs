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

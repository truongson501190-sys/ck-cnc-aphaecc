import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MACHINE_CATALOG,
  mergeMachineCatalogSources,
  normalizeLookupKey,
} from './machineCatalog.ts';

test('DB machine catalog excludes hardcode fallback when DB has 35 active machines', () => {
  const db = Array.from({ length: 35 }, (_, index) => ({
    name: `Máy DB ${index + 1}`,
    category: 'large' as const,
  }));
  const fromPlans = [{ name: 'Máy DB 1', category: 'large' as const }];

  const catalog = mergeMachineCatalogSources([db, fromPlans]);

  assert.equal(catalog.length, 35);
  assert.equal(catalog.some((item) => item.name === 'Máy CNC FB160HC'), false);
});

test('fallback catalog is used when DB machine catalog is empty', () => {
  const catalog = mergeMachineCatalogSources([[], MACHINE_CATALOG]);
  assert.equal(catalog.length, MACHINE_CATALOG.length);
});

test('machine filters match trim and case differences', () => {
  const planMachine = '  Máy Phay CNC Hision GNU  ';
  const dropdownMachine = 'máy phay cnc hision gnu';

  assert.equal(
    normalizeLookupKey(planMachine) === normalizeLookupKey(dropdownMachine),
    true
  );
});

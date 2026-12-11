import { describe, expect, it } from 'vitest';
// The contract this migration ends at. Later migrations have their own guard specs.
import contract from '../../migrations/snapshots/7ccd64374ba51b8a8cc3ae96b7ce75e60da794c50e7b9ead01b41f65e2d1805a/contract.json' with { type: 'json' };
// The parent: the driver history index migration.
import previous from '../../migrations/snapshots/10dca7c185dc943d1654f8a2a2db6333bf021e660c64d1014b1961b9726820bf/contract.json' with { type: 'json' };

type Column = { nullable: boolean; nativeType?: string; default?: unknown };
type Table = {
  columns: Record<string, Column>;
  checks?: { name?: string; expression: string }[];
};

describe('OD-230..OD-232 custody confirmation storage (additive)', () => {
  const tables = contract.storage.namespaces.public.entries.table as unknown as Record<string, Table>;
  const before = previous.storage.namespaces.public.entries.table as unknown as Record<string, Table>;

  it('adds only companies.requireCustodyBeforeStart (NOT NULL DEFAULT false) and shipment_history.source (nullable)', () => {
    expect(Object.keys(tables).sort()).toEqual(Object.keys(before).sort());
    for (const [name, table] of Object.entries(before)) {
      if (name === 'companies' || name === 'shipment_history') continue;
      expect(tables[name], name).toEqual(table);
    }
    const added = (name: string) =>
      Object.keys(tables[name].columns).filter((column) => !(column in before[name].columns));
    expect(added('companies')).toEqual(['requireCustodyBeforeStart']);
    expect(tables.companies.columns.requireCustodyBeforeStart).toMatchObject({
      nativeType: 'bool', nullable: false, default: { kind: 'literal', value: false },
    });
    expect(added('shipment_history')).toEqual(['source']);
    expect(tables.shipment_history.columns.source).toMatchObject({ nativeType: 'text', nullable: true });
    for (const name of ['companies', 'shipment_history'])
      for (const [column, definition] of Object.entries(before[name].columns))
        expect(tables[name].columns[column], `${name}.${column}`).toEqual(definition);
  });

  it('keeps every existing check and adds one check: source is null or a known method', () => {
    expect(tables.companies.checks).toEqual(before.companies.checks);
    const old = new Set(before.shipment_history.checks?.map((check) => check.expression) ?? []);
    const added = (tables.shipment_history.checks ?? []).filter((check) => !old.has(check.expression));
    expect(added.map((check) => check.expression)).toEqual([
      `"source" IS NULL OR "source" IN ('MANUAL','SCAN','ADMIN_OVERRIDE')`,
    ]);
  });
});

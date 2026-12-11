import { describe, expect, it } from 'vitest';
// The contract this migration ends at. Later migrations have their own guard specs.
import contract from '../../migrations/snapshots/ed42caa1ae833d90997314dd57ad2c6f4905a8171a9c4d8a15195b5ef098038f/contract.json' with { type: 'json' };
// The parent: the custody confirmation migration.
import previous from '../../migrations/snapshots/7ccd64374ba51b8a8cc3ae96b7ce75e60da794c50e7b9ead01b41f65e2d1805a/contract.json' with { type: 'json' };

type Table = { columns: Record<string, { nullable: boolean; nativeType?: string }>; checks?: { expression: string }[] };

describe('OD-234 custody holds storage (additive)', () => {
  const tables = contract.storage.namespaces.public.entries.table as unknown as Record<string, Table>;
  const before = previous.storage.namespaces.public.entries.table as unknown as Record<string, Table>;

  it('adds only the shipment_custody_holds table; every existing table is unchanged', () => {
    expect(Object.keys(tables).filter((name) => !(name in before))).toEqual(['shipment_custody_holds']);
    for (const [name, table] of Object.entries(before)) expect(tables[name], name).toEqual(table);
  });

  it('holds one row per parcel, tenant-keyed, with non-negative attempts', () => {
    const hold = tables.shipment_custody_holds;
    expect(Object.keys(hold.columns).sort()).toEqual(['actorId', 'attemptCount', 'companyId', 'createdAt', 'shipmentId', 'status']);
    for (const column of Object.values(hold.columns)) expect(column.nullable).toBe(false);
    expect(hold.checks?.map((check) => check.expression)).toEqual(['"attemptCount" >= 0']);
  });
});

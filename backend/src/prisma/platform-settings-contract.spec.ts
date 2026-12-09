import { describe, expect, it } from 'vitest';
// The contract at the end of the platform settings migration; later migrations change it again.
import contract from '../../migrations/snapshots/6b1ed899762fe76f11fed05a480a6c72176215c56510dc76c000106ae85000d1/contract.json' with { type: 'json' };
// The contract after the platform audit indexes, the parent of the platform settings migration.
import previous from '../../migrations/snapshots/652219ee322b481ccc47fbb4a05bf0bd2a418a0f4a6272478fad7ea7f1713352/contract.json' with { type: 'json' };

type Table = {
  columns: Record<string, { nullable: boolean; nativeType?: string }>;
  foreignKeys?: unknown[];
  checks?: { expression: string }[];
  primaryKey?: { columns: string[] };
};

describe('OD-95/OD-96 platform settings persistence', () => {
  const tables = contract.storage.namespaces.public.entries.table as unknown as Record<string, Table>;
  const before = previous.storage.namespaces.public.entries.table as unknown as Record<string, Table>;

  it('adds only the platform_settings table and leaves every existing table unchanged', () => {
    expect(Object.keys(tables).filter((name) => !(name in before))).toEqual(['platform_settings']);
    for (const [name, table] of Object.entries(before)) expect(tables[name], name).toEqual(table);
  });

  it('stores one row keyed PLATFORM with a bounded grace length and a revision', () => {
    const table = tables.platform_settings;
    expect(Object.keys(table.columns).sort()).toEqual(['graceDays', 'id', 'revision', 'updatedAt']);
    for (const column of Object.values(table.columns)) expect(column.nullable).toBe(false);
    expect(table.primaryKey?.columns).toEqual(['id']);
    expect(table.foreignKeys ?? []).toEqual([]);
    expect(table.checks?.map((check) => check.expression)).toEqual([
      '"id" = \'PLATFORM\' AND "graceDays" BETWEEN 0 AND 90 AND "revision" > 0',
    ]);
  });
});

import { describe, expect, it } from 'vitest';
// The contract this migration ends at; later migrations have their own guard specs.
import contract from '../../migrations/snapshots/d1c80ce67e11ee8391fad4bfa2550b7c8f457b2dc6cb79324fd1b59126dcf655/contract.json' with { type: 'json' };
// The contract before the warehouse admin migration (the platform settings migration's end).
import previous from '../../migrations/snapshots/6b1ed899762fe76f11fed05a480a6c72176215c56510dc76c000106ae85000d1/contract.json' with { type: 'json' };

type Table = {
  columns: Record<string, { nullable: boolean }>;
  uniques: { columns: string[] }[];
  foreignKeys?: {
    onDelete?: string;
    source: { columns: string[] };
    target: { tableName: string; columns: string[] };
  }[];
};

describe('OD-200..OD-203 warehouse administration persistence', () => {
  const tables = contract.storage.namespaces.public.entries
    .table as unknown as Record<string, Table>;
  const before = previous.storage.namespaces.public.entries
    .table as unknown as Record<string, Table>;

  it('adds only nullable columns to warehouses so every existing row stays valid', () => {
    const added = Object.keys(tables.warehouses.columns).filter(
      (name) => !(name in before.warehouses.columns),
    );
    expect(added.sort()).toEqual([
      'contactName',
      'instructions',
      'nameKey',
      'openingHours',
      'phone',
    ]);
    for (const name of added)
      expect(tables.warehouses.columns[name].nullable, name).toBe(true);
    for (const [name, column] of Object.entries(before.warehouses.columns))
      expect(tables.warehouses.columns[name], name).toEqual(column);
  });

  it('makes the name key unique per company, keeping the existing id and company unique', () => {
    expect(tables.warehouses.uniques).toContainEqual({
      columns: ['companyId', 'nameKey'],
    });
    expect(tables.warehouses.uniques).toContainEqual({
      columns: ['id', 'companyId'],
    });
  });

  it('adds only the warehouse_events table, whose history is never deleted with a company or warehouse', () => {
    expect(
      Object.keys(tables).filter((name) => !(name in before)),
    ).toEqual(['warehouse_events']);
    const events = tables.warehouse_events;
    expect(Object.keys(events.columns).sort()).toEqual([
      'action',
      'actorId',
      'companyId',
      'createdAt',
      'details',
      'id',
      'warehouseId',
    ]);
    for (const column of Object.values(events.columns))
      expect(column.nullable).toBe(false);
    expect(
      events.foreignKeys?.map((fk) => [
        fk.target.tableName,
        fk.source.columns,
        fk.onDelete,
      ]),
    ).toEqual([
      ['companies', ['companyId'], 'restrict'],
      ['warehouses', ['warehouseId', 'companyId'], 'restrict'],
    ]);
  });

  it('leaves every other existing table unchanged', () => {
    for (const [name, table] of Object.entries(before))
      if (name !== 'warehouses') expect(tables[name], name).toEqual(table);
  });
});

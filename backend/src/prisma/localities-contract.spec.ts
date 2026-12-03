import { describe, expect, it } from 'vitest';
// The contract this migration produced; later migrations are checked by their own specs.
import contract from '../../migrations/snapshots/b49126e4fb70d5e21a17c982c275c7625559a99d63317db4d090b5294ecd4407/contract.json' with { type: 'json' };
import previous from '../../migrations/snapshots/f4ed633b066611eba5b00dfc65971b91405ca7d9a716e02376bd7d1f472ddf21/contract.json' with { type: 'json' };

type Table = {
  columns: Record<string, { nullable: boolean; nativeType?: string }>;
  foreignKeys: {
    onDelete?: string;
    source: { columns: string[] };
    target: { tableName: string; columns: string[] };
  }[];
  uniques?: { columns: string[] }[];
};

describe('OD-105 additive locality persistence (Phase 4 PR-1)', () => {
  const tables = contract.storage.namespaces.public.entries.table as Record<string, Table>;
  const before = previous.storage.namespaces.public.entries.table as Record<string, Table>;
  it('changes no existing table and adds only the locality list and zone links', () => {
    for (const [name, table] of Object.entries(before)) expect(tables[name], name).toEqual(table);
    expect(Object.keys(tables).filter((name) => !(name in before)).sort()).toEqual(['delivery_zone_localities', 'localities']);
  });
  it('keeps one zone per locality per company and links only to the same company zone', () => {
    const links = tables.delivery_zone_localities;
    expect(links.uniques).toContainEqual({ columns: ['companyId', 'localityId'] });
    expect(links.foreignKeys).toContainEqual(expect.objectContaining({
      onDelete: 'restrict',
      source: expect.objectContaining({ columns: ['zoneId', 'companyId'] }),
      target: expect.objectContaining({ tableName: 'delivery_zones', columns: ['id', 'companyId'] }),
    }));
    expect(links.foreignKeys).toContainEqual(expect.objectContaining({
      onDelete: 'restrict',
      source: expect.objectContaining({ columns: ['localityId'] }),
      target: expect.objectContaining({ tableName: 'localities', columns: ['id'] }),
    }));
    for (const column of ['companyId', 'zoneId', 'localityId', 'createdById'])
      expect(links.columns[column], column).toMatchObject({ nullable: false });
  });
  it('stores localities as platform reference rows without a tenant', () => {
    expect(tables.localities.columns).not.toHaveProperty('companyId');
    expect(tables.localities.foreignKeys).toEqual([]);
  });
});

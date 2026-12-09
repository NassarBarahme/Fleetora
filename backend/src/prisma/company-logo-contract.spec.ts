import { describe, expect, it } from 'vitest';
// The contract this migration ends at. Later migrations have their own guard specs.
import contract from '../../migrations/snapshots/9bec8b3db0877cf4df4fc81ca28094c6a5bca03f5a68b372b95697c0fa88fdf4/contract.json' with { type: 'json' };
// The contract after the company profile contact fields, the parent of this migration.
import previous from '../../migrations/snapshots/a9e74e82ab6c03d23bed0d3aee2d5d2b6c229a56a4f22e4b56909487bda71d83/contract.json' with { type: 'json' };

type Table = {
  columns: Record<string, { nativeType: string; nullable: boolean }>;
  primaryKey: { columns: string[] };
  foreignKeys: { onDelete?: string; source: { columns: string[] }; target: { tableName: string; columns: string[] } }[];
  checks?: { expression: string }[];
};

describe('OD-214 company logo storage (additive)', () => {
  const tables = contract.storage.namespaces.public.entries.table as unknown as Record<string, Table>;
  const before = previous.storage.namespaces.public.entries.table as unknown as Record<string, Table>;

  it('adds only the company_logos table and leaves every existing table unchanged', () => {
    const added = Object.keys(tables).filter((name) => !(name in before));
    expect(added).toEqual(['company_logos']);
    for (const [name, table] of Object.entries(before)) expect(tables[name], name).toEqual(table);
  });

  it('stores one processed WebP per company, owned by the company and removed with it', () => {
    const logo = tables.company_logos;
    expect(Object.keys(logo.columns).sort()).toEqual(['byteSize', 'bytes', 'companyId', 'contentType', 'updatedAt', 'version']);
    expect(logo.columns.bytes).toMatchObject({ nativeType: 'bytea', nullable: false });
    for (const column of Object.values(logo.columns)) expect(column.nullable).toBe(false);
    expect(logo.primaryKey.columns).toEqual(['companyId']);
    expect(logo.foreignKeys).toHaveLength(1);
    expect(logo.foreignKeys[0]).toMatchObject({ source: { columns: ['companyId'] }, target: { tableName: 'companies', columns: ['id'] }, onDelete: 'cascade' });
  });

  it('bounds the stored image in the database as well as in the application', () => {
    const expressions = (tables.company_logos.checks ?? []).map((check) => check.expression);
    expect(expressions).toContain('"contentType" = \'image/webp\'');
    expect(expressions.some((expression) => expression.includes('<= 1048576') && expression.includes('octet_length("bytes") = "byteSize"'))).toBe(true);
    expect(expressions).toContain('"version" > 0');
  });
});

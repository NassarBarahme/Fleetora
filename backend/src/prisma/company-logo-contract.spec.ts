import { describe, expect, it } from 'vitest';
// The contract this migration ends at. Later migrations have their own guard specs.
import contract from '../../migrations/snapshots/b041cdc0ed201cfaf3d10bf0ac89954b286fac03a64e224cdd7d5414f8cd064d/contract.json' with { type: 'json' };
// The contract after the history sequence migration, the parent of this migration (it also adds the company profile contact columns, see company-profile-contract.spec.ts).
import previous from '../../migrations/snapshots/090cb3057f408628c18f46b517811d03bcf9f3e85e373289920ba776cb49a4fa/contract.json' with { type: 'json' };

type Table = {
  columns: Record<string, { nativeType: string; nullable: boolean }>;
  primaryKey: { columns: string[] };
  foreignKeys: { onDelete?: string; source: { columns: string[] }; target: { tableName: string; columns: string[] } }[];
  checks?: { expression: string }[];
};

describe('OD-214 company logo storage (additive)', () => {
  const tables = contract.storage.namespaces.public.entries.table as unknown as Record<string, Table>;
  const before = previous.storage.namespaces.public.entries.table as unknown as Record<string, Table>;

  it('adds only the company_logos table and leaves every existing table except companies unchanged', () => {
    const added = Object.keys(tables).filter((name) => !(name in before));
    expect(added).toEqual(['company_logos']);
    for (const [name, table] of Object.entries(before)) if (name !== 'companies') expect(tables[name], name).toEqual(table);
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

import { describe, expect, it } from 'vitest';
// The contract this migration ends at. Later migrations have their own guard specs.
import contract from '../../migrations/snapshots/b041cdc0ed201cfaf3d10bf0ac89954b286fac03a64e224cdd7d5414f8cd064d/contract.json' with { type: 'json' };
// The contract after the history sequence migration, the parent of this migration (it also adds company_logos, see company-logo-contract.spec.ts).
import previous from '../../migrations/snapshots/090cb3057f408628c18f46b517811d03bcf9f3e85e373289920ba776cb49a4fa/contract.json' with { type: 'json' };

type Table = {
  columns: Record<string, { nullable: boolean; nativeType?: string }>;
  checks?: { name?: string; expression: string }[];
};

describe('OD-212 company profile contact storage (additive)', () => {
  const tables = contract.storage.namespaces.public.entries.table as unknown as Record<string, Table>;
  const before = previous.storage.namespaces.public.entries.table as unknown as Record<string, Table>;

  it('adds only the email, website and taxNumber columns to companies and no other table', () => {
    expect(Object.keys(tables).filter((name) => name !== 'company_logos').sort()).toEqual(Object.keys(before).sort());
    for (const [name, table] of Object.entries(before)) {
      if (name === 'companies') continue;
      expect(tables[name], name).toEqual(table);
    }
    const added = Object.keys(tables.companies.columns).filter((column) => !(column in before.companies.columns)).sort();
    expect(added).toEqual(['email', 'taxNumber', 'website']);
    for (const column of added) expect(tables.companies.columns[column]).toMatchObject({ nativeType: 'text', nullable: true });
    for (const [column, definition] of Object.entries(before.companies.columns)) expect(tables.companies.columns[column], column).toEqual(definition);
  });

  it('keeps every existing check and adds one bounded-format check for the new columns', () => {
    const old = new Set(before.companies.checks?.map((check) => check.expression));
    const now = tables.companies.checks ?? [];
    for (const expression of old) expect(now.map((check) => check.expression)).toContain(expression);
    const added = now.filter((check) => !old.has(check.expression));
    expect(added).toHaveLength(1);
    expect(added[0].expression).toContain('length("email") BETWEEN 3 AND 254');
    expect(added[0].expression).toContain('length("website") <= 2048');
    expect(added[0].expression).toContain("'^https?://'");
    expect(added[0].expression).toContain('length("taxNumber") BETWEEN 1 AND 40');
  });
});

import { describe, expect, it } from 'vitest';
// The contract this migration ends at. Later migrations have their own guard specs.
import contract from '../../migrations/snapshots/a9e74e82ab6c03d23bed0d3aee2d5d2b6c229a56a4f22e4b56909487bda71d83/contract.json' with { type: 'json' };
// The contract after the warehouse admin details, the parent of this migration.
import previous from '../../migrations/snapshots/d1c80ce67e11ee8391fad4bfa2550b7c8f457b2dc6cb79324fd1b59126dcf655/contract.json' with { type: 'json' };

type Table = {
  columns: Record<string, { nullable: boolean; nativeType?: string }>;
  checks?: { name?: string; expression: string }[];
};

describe('OD-212 company profile contact storage (additive)', () => {
  const tables = contract.storage.namespaces.public.entries.table as unknown as Record<string, Table>;
  const before = previous.storage.namespaces.public.entries.table as unknown as Record<string, Table>;

  it('adds only the email, website and taxNumber columns to companies and no other table', () => {
    expect(Object.keys(tables).sort()).toEqual(Object.keys(before).sort());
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

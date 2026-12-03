import { describe, expect, it } from 'vitest';
// The contract this migration produced; later migrations are checked by their own specs.
import contract from '../../migrations/snapshots/f4ed633b066611eba5b00dfc65971b91405ca7d9a716e02376bd7d1f472ddf21/contract.json' with { type: 'json' };
import previous from '../../migrations/snapshots/de67dfa329185b1c82e75ff161a1a610b083b5e2119937d388d8cda67ce255a8/contract.json' with { type: 'json' };

type Table = {
  columns: Record<string, { nullable: boolean; nativeType?: string }>;
  foreignKeys?: {
    onDelete?: string;
    source: { columns: string[] };
    target: { tableName: string; columns: string[] };
  }[];
  uniques?: { columns: string[] }[];
};
const NEW = ['company_plan_assignments', 'company_limit_exceptions', 'company_payments'];

describe('OD-62..OD-68 additive plan assignment persistence', () => {
  const tables = contract.storage.namespaces.public.entries.table as Record<string, Table>;
  const before = previous.storage.namespaces.public.entries.table as Record<string, Table>;
  it('changes no existing table, including companies (only three new tables)', () => {
    for (const [name, table] of Object.entries(before)) expect(tables[name], name).toEqual(table);
    expect(Object.keys(tables).filter((name) => !(name in before)).sort()).toEqual([...NEW].sort());
  });
  it('links each new table to its company with RESTRICT and the history to immutable plan versions', () => {
    for (const name of NEW)
      expect(tables[name].foreignKeys, name).toContainEqual(
        expect.objectContaining({
          // Owner decision (OD-62/OD-67): never deleted with a company.
          onDelete: 'restrict',
          source: expect.objectContaining({ columns: ['companyId'] }),
          target: expect.objectContaining({ tableName: 'companies', columns: ['id'] }),
        }),
      );
    for (const column of ['planVersionId', 'previousVersionId'])
      expect(tables.company_plan_assignments.foreignKeys).toContainEqual(
        expect.objectContaining({
          onDelete: 'restrict',
          source: expect.objectContaining({ columns: [column] }),
          target: expect.objectContaining({ tableName: 'platform_plan_versions', columns: ['id'] }),
        }),
      );
    expect(tables.company_plan_assignments.uniques).toContainEqual({ columns: ['companyId', 'sequence'] });
  });
  it('stores payment amounts as BigInt minor units (OD-18) and keeps voids instead of deleting', () => {
    const columns = tables.company_payments.columns;
    expect(columns.amountMinor).toMatchObject({ nullable: false, nativeType: 'int8' });
    for (const column of ['voidedAt', 'voidedById', 'voidReason'])
      expect(columns[column], column).toMatchObject({ nullable: true });
  });
});

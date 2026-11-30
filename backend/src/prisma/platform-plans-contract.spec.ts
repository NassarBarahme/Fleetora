import { describe, expect, it } from 'vitest';
import contract from './generated/contract.json' with { type: 'json' };
import previous from '../../migrations/snapshots/42423f78f368b58d8787c2f0f58a0a581f171ba0534946cc66b4f1321f8637f3/contract.json' with { type: 'json' };

type Table = {
  columns: Record<string, { nullable: boolean }>;
  foreignKeys?: {
    onDelete?: string;
    source: { columns: string[] };
    target: { tableName: string; columns: string[] };
  }[];
  uniques?: { columns: string[] }[];
};
describe('OD-17/OD-60 additive platform plan catalogue persistence', () => {
  const tables = contract.storage.namespaces.public.entries.table as Record<
    string,
    Table
  >;
  const before = previous.storage.namespaces.public.entries.table as Record<
    string,
    Table
  >;
  it('preserves every existing table except one nullable plan link on companies', () => {
    for (const [name, table] of Object.entries(before))
      if (name !== 'companies') expect(tables[name], name).toEqual(table);
    const { platformPlanVersionId, ...columns } = tables.companies.columns;
    expect(columns).toEqual(before.companies.columns);
    expect(platformPlanVersionId).toMatchObject({ nullable: true });
    expect(tables.companies.foreignKeys).toEqual(
      expect.arrayContaining(before.companies.foreignKeys ?? []),
    );
    expect(tables.companies.foreignKeys).toContainEqual(
      expect.objectContaining({
        onDelete: 'restrict',
        source: expect.objectContaining({
          columns: ['platformPlanVersionId'],
        }),
        target: expect.objectContaining({
          tableName: 'platform_plan_versions',
          columns: ['id'],
        }),
      }),
    );
  });
  it('keeps the catalogue separate from company-owned merchant plans and unique per version', () => {
    for (const name of [
      'platform_plans',
      'platform_plan_versions',
      'platform_plan_events',
    ])
      expect(tables[name].columns, name).not.toHaveProperty('companyId');
    expect(tables.platform_plans.uniques).toContainEqual({
      columns: ['systemKey'],
    });
    expect(tables.platform_plan_versions.uniques).toContainEqual({
      columns: ['planId', 'version'],
    });
  });
});

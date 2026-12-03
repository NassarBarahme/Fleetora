import { describe, expect, it } from 'vitest';
// Pinned to the contract before Phase 4 PR-3; later migrations are checked by their own specs.
import contract from '../../migrations/snapshots/c1dc000324311b425442673c59626969bfd80485354ce51d1e7199cec82c76aa/contract.json' with { type: 'json' };
import previous from '../../migrations/snapshots/b49126e4fb70d5e21a17c982c275c7625559a99d63317db4d090b5294ecd4407/contract.json' with { type: 'json' };

type Table = {
  columns: Record<string, { nullable: boolean; nativeType?: string }>;
  foreignKeys: { onDelete?: string; source: { columns: string[] }; target: { tableName: string; columns: string[] } }[];
  uniques?: { columns: string[] }[];
  indexes?: { columns: string[]; unique?: boolean; where?: string }[];
};
const NEW = ['merchant_pricing_versions', 'pricing_plan_version_tariffs', 'pricing_plan_versions'];

describe('Phase 4 PR-2 additive pricing version persistence', () => {
  const tables = contract.storage.namespaces.public.entries.table as unknown as Record<string, Table>;
  const before = previous.storage.namespaces.public.entries.table as unknown as Record<string, Table>;
  it('changes no existing table and adds only the three version tables', () => {
    for (const [name, table] of Object.entries(before)) expect(tables[name], name).toEqual(table);
    expect(Object.keys(tables).filter((name) => !(name in before)).sort()).toEqual(NEW);
  });
  it('scopes every reference to the same company with RESTRICT (never deleted with their parents)', () => {
    for (const name of NEW)
      for (const foreignKey of tables[name].foreignKeys) {
        expect(foreignKey, `${name}->${foreignKey.target.tableName}`).toHaveProperty('onDelete', 'restrict');
        if (foreignKey.target.tableName === 'companies') continue;
        expect(foreignKey.source.columns, `${name}->${foreignKey.target.tableName}`).toContain('companyId');
      }
    expect(tables.pricing_plan_versions.foreignKeys).toContainEqual(expect.objectContaining({
      source: expect.objectContaining({ columns: ['companyId', 'currency'] }),
      target: expect.objectContaining({ tableName: 'companies', columns: ['id', 'currency'] }),
    }));
  });
  it('stores money as BigInt minor units and numbers versions uniquely per plan and merchant', () => {
    for (const column of ['feeMinor', 'discountMinor', 'promotionDiscountMinor'])
      expect(tables.pricing_plan_version_tariffs.columns[column], column).toMatchObject({ nullable: false, nativeType: 'int8' });
    expect(tables.merchant_pricing_versions.columns.discountMinor).toMatchObject({ nullable: false, nativeType: 'int8' });
    expect(tables.pricing_plan_versions.uniques).toContainEqual({ columns: ['planId', 'version', 'companyId'] });
    expect(tables.pricing_plan_version_tariffs.uniques).toContainEqual({ columns: ['versionId', 'zoneId', 'companyId'] });
    expect(tables.merchant_pricing_versions.uniques).toContainEqual({ columns: ['merchantId', 'sequence', 'companyId'] });
    expect(tables.merchant_pricing_versions.indexes).toContainEqual(expect.objectContaining({ columns: ['merchantId'], unique: true }));
  });
});

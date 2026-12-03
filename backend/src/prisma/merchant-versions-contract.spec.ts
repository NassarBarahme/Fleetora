import { describe, expect, it } from 'vitest';
// Pinned to the contract after Phase 4 PR-3; later migrations are checked by their own specs.
import contract from '../../migrations/snapshots/49d726648bc3f0a53363fa7ccd731f4752f0a5af95a68e60b53f38672efd1d85/contract.json' with { type: 'json' };
import previous from '../../migrations/snapshots/c1dc000324311b425442673c59626969bfd80485354ce51d1e7199cec82c76aa/contract.json' with { type: 'json' };

type Table = {
  columns: Record<string, { nullable: boolean; nativeType?: string }>;
  foreignKeys: { onDelete?: string; source: { columns: string[] }; target: { tableName: string; columns: string[] } }[];
  checks?: { expression: string }[];
  indexes?: { columns: string[]; unique?: boolean; where?: string }[];
  uniques?: { columns: string[] }[];
};
const CHANGED = ['merchant_plans', 'merchant_pricing_versions', 'shipments'];

describe('Phase 4 PR-3 merchant version persistence', () => {
  const tables = contract.storage.namespaces.public.entries.table as unknown as Record<string, Table>;
  const before = previous.storage.namespaces.public.entries.table as unknown as Record<string, Table>;
  it('adds only the event table and leaves every other existing table unchanged', () => {
    for (const [name, table] of Object.entries(before)) if (!CHANGED.includes(name)) expect(tables[name], name).toEqual(table);
    expect(Object.keys(tables).filter((name) => !(name in before))).toEqual(['merchant_pricing_events']);
  });
  it('only adds nullable or defaulted columns to changed tables and keeps their existing columns', () => {
    for (const name of CHANGED) {
      for (const [column, definition] of Object.entries(before[name].columns)) expect(tables[name].columns[column], `${name}.${column}`).toEqual(definition);
      for (const column of Object.keys(tables[name].columns).filter((column) => !(column in before[name].columns))) {
        const definition = tables[name].columns[column] as { nullable: boolean; default?: unknown };
        expect(definition.nullable || definition.default !== undefined, `${name}.${column}`).toBe(true);
      }
      expect(tables[name].foreignKeys).toEqual(expect.arrayContaining(before[name].foreignKeys));
    }
    expect(tables.shipments.columns.merchantPricingVersionId).toMatchObject({ nullable: true });
    expect(tables.shipments.columns.pricingPlanVersionId).toMatchObject({ nullable: true });
  });
  it('widens the version lifecycle and enforces one open change and one ACTIVE version per merchant', () => {
    const versions = tables.merchant_pricing_versions;
    expect(versions.checks?.some((check) => check.expression.includes("'PENDING_MERCHANT'") && check.expression.includes("'EXPIRED'"))).toBe(true);
    expect(versions.indexes).toEqual(expect.arrayContaining([
      expect.objectContaining({ columns: ['merchantId'], unique: true, where: expect.stringContaining("'ACTIVE'") }),
      expect.objectContaining({ columns: ['merchantId'], unique: true, where: expect.stringContaining("'PENDING_MERCHANT'") }),
    ]));
    expect(tables.merchant_plans.indexes).toEqual(expect.arrayContaining([
      expect.objectContaining({ columns: ['companyId'], unique: true, where: expect.stringContaining('isDefault') }),
    ]));
    for (const name of ['merchant_pricing_events', 'merchant_pricing_versions', 'shipments'])
      for (const foreignKey of tables[name].foreignKeys.filter((key) => !before[name] || !before[name].foreignKeys.some((old) => JSON.stringify(old) === JSON.stringify(key)))) {
        expect(foreignKey, `${name}->${foreignKey.target.tableName}`).toHaveProperty('onDelete', 'restrict');
        if (foreignKey.target.tableName !== 'companies') expect(foreignKey.source.columns).toContain('companyId');
      }
  });
});

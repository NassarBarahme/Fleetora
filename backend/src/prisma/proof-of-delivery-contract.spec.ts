import { describe, expect, it } from 'vitest';
// The contract this migration ends at. Later migrations have their own guard specs.
import contract from '../../migrations/snapshots/4e45c093a9ff8b206d2c29544db75af51ec204037d2e1eb833eb0a41913194eb/contract.json' with { type: 'json' };
// The parent: the custody holds migration.
import previous from '../../migrations/snapshots/ed42caa1ae833d90997314dd57ad2c6f4905a8171a9c4d8a15195b5ef098038f/contract.json' with { type: 'json' };

type Table = { columns: Record<string, { nullable: boolean; nativeType?: string; default?: unknown }>; checks?: { expression: string }[] };

describe('OD-235 proof of delivery storage (additive)', () => {
  const tables = contract.storage.namespaces.public.entries.table as unknown as Record<string, Table>;
  const before = previous.storage.namespaces.public.entries.table as unknown as Record<string, Table>;

  it('adds three tables and one company column; every other table is unchanged', () => {
    expect(Object.keys(tables).filter((name) => !(name in before)).sort()).toEqual(['delivery_proofs', 'merchant_proof_policies', 'proof_photos']);
    for (const [name, table] of Object.entries(before)) {
      if (name === 'companies') continue;
      expect(tables[name], name).toEqual(table);
    }
    expect(Object.keys(tables.companies.columns).filter((column) => !(column in before.companies.columns))).toEqual(['proofOfDeliveryPolicy']);
    expect(tables.companies.columns.proofOfDeliveryPolicy).toMatchObject({ nativeType: 'text', nullable: false, default: { kind: 'literal', value: 'NONE' } });
    for (const [column, definition] of Object.entries(before.companies.columns)) expect(tables.companies.columns[column], column).toEqual(definition);
  });

  it('restricts the policy values and keeps purged rows as tombstones without data', () => {
    const expressions = (name: string) => (tables[name].checks ?? []).map((check) => check.expression).join(' ');
    expect(expressions('companies')).toContain(`"proofOfDeliveryPolicy" IN ('NONE','RECIPIENT_NAME','PHOTO')`);
    expect(expressions('merchant_proof_policies')).toContain(`"policy" IN ('NONE','RECIPIENT_NAME','PHOTO')`);
    expect(expressions('delivery_proofs')).toContain('length("recipientName") BETWEEN 2 AND 80');
    for (const column of ['storageKey', 'byteSize', 'width', 'height', 'attachedAt', 'purgedAt']) expect(tables.proof_photos.columns[column].nullable, column).toBe(true);
    for (const column of ['recipientName', 'photoId', 'purgedAt']) expect(tables.delivery_proofs.columns[column].nullable, column).toBe(true);
  });
});

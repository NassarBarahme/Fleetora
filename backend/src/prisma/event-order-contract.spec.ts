import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// The contract this migration ends at. Later migrations have their own guard specs.
import contract from '../../migrations/snapshots/090cb3057f408628c18f46b517811d03bcf9f3e85e373289920ba776cb49a4fa/contract.json' with { type: 'json' };
// The contract warehouse administration: the parent of the event order migration.
import previous from '../../migrations/snapshots/d1c80ce67e11ee8391fad4bfa2550b7c8f457b2dc6cb79324fd1b59126dcf655/contract.json' with { type: 'json' };

type Table = { columns: Record<string, { nullable: boolean; nativeType?: string; default?: { expression: string } }> };

/** History tables whose lists are read newest first: a shared timestamp must never decide the order. */
const HISTORY_TABLES = [
  'company_access_events',
  'platform_access_events',
  'platform_plan_events',
  'merchant_access_events',
  'shipment_history',
  'company_limit_exceptions',
  'company_payments',
] as const;

describe('deterministic order of history rows', () => {
  const tables = contract.storage.namespaces.public.entries.table as unknown as Record<string, Table>;
  const before = previous.storage.namespaces.public.entries.table as unknown as Record<string, Table>;

  it('adds one sequence-backed bigint to each history table and changes nothing else', () => {
    for (const name of HISTORY_TABLES) {
      expect(tables[name].columns.sequence, name).toMatchObject({
        nativeType: 'int8',
        nullable: false,
        default: { expression: 'autoincrement()' },
      });
      const { sequence: _sequence, ...rest } = tables[name].columns;
      expect(rest, name).toEqual(before[name].columns);
    }
    expect(Object.keys(tables).sort()).toEqual(Object.keys(before).sort());
  });

  const root = fileURLToPath(new URL('../modules/', import.meta.url));
  const source = (file: string) => readFileSync(`${root}${file}`, 'utf8');
  const count = (text: string, needle: string) => text.split(needle).length - 1;

  it('orders every history read by the sequence after its timestamp', () => {
    const companies = source('companies/companies.repository.ts');
    expect(count(companies, '(e) => e.createdAt.desc(), (e) => e.sequence.desc()')).toBe(2);
    const audit = source('platform-audit/platform-audit.repository.ts');
    expect(audit).toContain('ORDER BY f.at DESC, f.source, f.sequence DESC, f.id DESC');
    expect(audit).toContain('ORDER BY p.at DESC NULLS LAST, p.source, p.sequence DESC, p.id DESC');
    expect(source('merchant-access/merchant-access.service.ts')).toContain('(event) => event.sequence.desc()');
    expect(source('parcels/parcel-operations.repository.ts')).toContain(
      '(e) => e.occurredAt.desc(), (e) => e.sequence.desc(), (e) => e.id.desc()',
    );
    const subscription = source('platform-plans/company-subscription.repository.ts');
    expect(subscription).toContain('(e) => e.sequence.desc()');
    expect(subscription).toContain('(p) => p.sequence.desc()');
  });
});

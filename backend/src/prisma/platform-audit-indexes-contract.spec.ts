import { describe, expect, it } from 'vitest';
// Pinned to the contract this migration produced; later migrations are checked by their own specs.
import contract from '../../migrations/snapshots/652219ee322b481ccc47fbb4a05bf0bd2a418a0f4a6272478fad7ea7f1713352/contract.json' with { type: 'json' };
// The contract after Phase 4 PR-3, the parent of the platform audit index migration.
import previous from '../../migrations/snapshots/49d726648bc3f0a53363fa7ccd731f4752f0a5af95a68e60b53f38672efd1d85/contract.json' with { type: 'json' };

type Table = { indexes?: { columns: string[]; unique?: boolean }[] };
const CHANGED = ['company_access_events', 'platform_plan_events'];

describe('BR-053/OD-80 platform audit index persistence', () => {
  const tables = contract.storage.namespaces.public.entries.table as unknown as Record<string, Table>;
  const before = previous.storage.namespaces.public.entries.table as unknown as Record<string, Table>;
  it('adds no table and leaves every table other than the two event tables unchanged', () => {
    expect(Object.keys(tables).sort()).toEqual(Object.keys(before).sort());
    for (const [name, table] of Object.entries(before)) if (!CHANGED.includes(name)) expect(tables[name], name).toEqual(table);
  });
  it('only adds one non-unique createdAt index to each event table', () => {
    for (const name of CHANGED) {
      const { indexes: after = [], ...rest } = tables[name];
      const { indexes: earlier = [], ...restBefore } = before[name];
      expect(rest, name).toEqual(restBefore);
      expect(after, name).toEqual(expect.arrayContaining(earlier));
      const added = after.filter((index) => !earlier.some((old) => JSON.stringify(old) === JSON.stringify(index)));
      expect(added, name).toEqual([expect.objectContaining({ columns: ['createdAt'], unique: false })]);
    }
  });
});

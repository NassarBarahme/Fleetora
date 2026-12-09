import { describe, expect, it } from 'vitest';
import {
  changedFields,
  nameKey,
  type WarehouseEditable,
} from './warehouse-rules.js';

const base: WarehouseEditable = {
  name: 'Main Hub',
  address: 'Fictional industrial zone 4',
  phone: null,
  contactName: null,
  openingHours: null,
  instructions: null,
  latitude: null,
  longitude: null,
};

// OD-201: names are unique per company ignoring letter case and spacing.
describe('warehouse name key', () => {
  it('ignores letter case, surrounding space and repeated spaces', () => {
    expect(nameKey('  Main   HUB ')).toBe('main hub');
    expect(nameKey('Main Hub')).toBe(nameKey('main hub'));
  });

  it('keeps different names different', () => {
    expect(nameKey('Main Hub')).not.toBe(nameKey('Main Hub 2'));
  });

  it('leaves Arabic names readable and stable', () => {
    expect(nameKey(' مستودع   نابلس ')).toBe('مستودع نابلس');
  });
});

// OD-203: the audit record names which fields changed, never their values.
describe('warehouse changed fields', () => {
  it('is empty when nothing changed', () => {
    expect(changedFields(base, { ...base })).toEqual([]);
  });

  it('lists each changed field once, in a stable order', () => {
    expect(
      changedFields(base, {
        ...base,
        phone: '+970 2 123 4567',
        name: 'Main Hub North',
        latitude: 31.9,
        longitude: 35.2,
      }),
    ).toEqual(['name', 'phone', 'latitude', 'longitude']);
  });

  it('treats clearing an optional field as a change', () => {
    expect(
      changedFields({ ...base, instructions: 'Gate B' }, base),
    ).toEqual(['instructions']);
  });
});

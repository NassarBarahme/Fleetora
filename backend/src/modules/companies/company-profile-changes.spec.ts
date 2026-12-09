import { describe, expect, it } from 'vitest';
import { changedProfileFields } from './company-profile-changes.js';

const before = { name: 'Fixture', phone: '0591', address: 'Street', email: null, website: null, taxNumber: null };

describe('OD-212 audit: changed profile field names', () => {
  it('names only the fields that really changed, in a fixed order', () => {
    expect(changedProfileFields(before, { name: 'Fixture 2', phone: '0591', address: 'Street', email: 'a@b.example', website: undefined, taxNumber: undefined })).toEqual(['name', 'email']);
    expect(changedProfileFields(before, { name: 'Fixture', phone: '', address: 'Other', email: undefined, website: 'https://fixture.example', taxNumber: '123' })).toEqual(['phone', 'address', 'website', 'taxNumber']);
  });
  it('treats an empty string and null as the same empty value, and an absent field as unchanged', () => {
    expect(changedProfileFields(before, { name: 'Fixture', phone: '0591', address: 'Street', email: '', website: '', taxNumber: '' })).toEqual([]);
    expect(changedProfileFields({ ...before, email: 'a@b.example' }, { name: 'Fixture', phone: '0591', address: 'Street', email: undefined, website: undefined, taxNumber: undefined })).toEqual([]);
    expect(changedProfileFields({ ...before, email: 'a@b.example' }, { name: 'Fixture', phone: '0591', address: 'Street', email: '', website: undefined, taxNumber: undefined })).toEqual(['email']);
  });
  it('returns names, never values', () => {
    const names = changedProfileFields(before, { name: 'Secret company name', phone: '0599999999', address: 'Street', email: 'private@fixture.example', website: undefined, taxNumber: undefined });
    expect(JSON.stringify(names)).not.toMatch(/Secret|0599999999|private@/);
  });
});

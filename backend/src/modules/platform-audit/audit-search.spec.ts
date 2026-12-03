import { describe, expect, it } from 'vitest';
import { normalizeLookupSearch } from '../parcels/lookup-search.js';
import { DIACRITICS, FOLD_FROM, FOLD_TO } from './audit-search.js';

/** The SQL-side normalization must match the request-side one, or Arabic searches silently miss. */
const sqlSide = (value: string) =>
  [...value.replace(new RegExp(DIACRITICS, 'g'), '')].map((ch) => { const at = FOLD_FROM.indexOf(ch); return at < 0 ? ch : FOLD_TO[at]; }).join('').toLowerCase();

describe('platform audit Arabic search normalization', () => {
  it('keeps every Arabic letter and strips only marks and tatweel', () => {
    expect([...DIACRITICS].map((ch) => ch.codePointAt(0)!.toString(16))).toEqual(['5b', '610', '2d', '61a', '64b', '2d', '65f', '670', '6d6', '2d', '6ed', '640', '5d']);
    for (let code = 0x0621; code <= 0x064a; code++) if (code !== 0x0640) expect(new RegExp(DIACRITICS).test(String.fromCharCode(code))).toBe(false);
  });
  it('matches normalizeLookupSearch on names with diacritics, tatweel and letter variants', () => {
    for (const name of ['أَحْـمد للنقل', 'إسراء', 'آمنة', 'مستشفى الرحمة', 'Al-Quds Express'])
      expect(sqlSide(name)).toBe(normalizeLookupSearch(name));
  });
});

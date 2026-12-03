import { describe, expect, it } from 'vitest';
import { planZoneTownLinks } from './zone-town-autolink.js';

const towns = [
  { id: 'nablus', nameAr: 'نابلس', nameEn: 'Nablus' },
  { id: 'ramallah', nameAr: 'رام الله', nameEn: 'Ramallah' },
  { id: 'hebron', nameAr: 'الخليل', nameEn: 'Hebron' },
  { id: 'qalqilya', nameAr: 'قلقيلية', nameEn: 'Qalqilya' },
];
const zone = (id: string, city: string, active = true) => ({ id, name: `Zone ${id}`, city, active });

describe('OD-105 zone ↔ town auto-link plan', () => {
  it('links a zone whose city exactly names a town after Arabic normalization', () => {
    const plan = planZoneTownLinks(
      [zone('a', 'نابـلس'), zone('b', ' رام  الله '), zone('c', 'قلقيليه'), zone('d', 'Hebron')],
      towns,
      [],
    );
    expect(plan.links).toEqual([
      { zoneId: 'a', localityId: 'nablus' },
      { zoneId: 'b', localityId: 'ramallah' },
      { zoneId: 'c', localityId: 'qalqilya' },
      { zoneId: 'd', localityId: 'hebron' },
    ]);
    expect(plan.unmatched).toEqual([]);
  });

  it('never matches partially: no article stripping, prefixes or containment', () => {
    const plan = planZoneTownLinks([zone('a', 'خليل'), zone('b', 'نابلس - المدينة'), zone('c', 'Ram')], towns, []);
    expect(plan.links).toEqual([]);
    expect(plan.unmatched.map((row) => row.reason)).toEqual(['NO_MATCHING_TOWN', 'NO_MATCHING_TOWN', 'NO_MATCHING_TOWN']);
  });

  it('skips a town already linked in the company, and is a no-op for its own link', () => {
    const plan = planZoneTownLinks(
      [zone('a', 'نابلس'), zone('b', 'رام الله')],
      towns,
      [{ zoneId: 'a', localityId: 'nablus' }, { zoneId: 'other', localityId: 'ramallah' }],
    );
    expect(plan.links).toEqual([]);
    expect(plan.unmatched).toEqual([{ zoneId: 'b', name: 'Zone b', city: 'رام الله', reason: 'TOWN_IN_ANOTHER_ZONE' }]);
  });

  it('links nobody when several zones name the same unlinked town', () => {
    const plan = planZoneTownLinks([zone('a', 'نابلس'), zone('b', 'Nablus')], towns, []);
    expect(plan.links).toEqual([]);
    expect(plan.unmatched.map((row) => [row.zoneId, row.reason])).toEqual([
      ['a', 'TOWN_CLAIMED_BY_SEVERAL_ZONES'],
      ['b', 'TOWN_CLAIMED_BY_SEVERAL_ZONES'],
    ]);
  });

  it('reports ambiguous town names and inactive zones instead of guessing', () => {
    const plan = planZoneTownLinks(
      [zone('a', 'بيتا'), zone('b', 'نابلس', false)],
      [...towns, { id: 'beita-1', nameAr: 'بيتا', nameEn: 'Beita' }, { id: 'beita-2', nameAr: 'بيتا', nameEn: 'Beita North' }],
      [],
    );
    expect(plan.links).toEqual([]);
    expect(plan.unmatched.map((row) => [row.zoneId, row.reason])).toEqual([
      ['a', 'AMBIGUOUS_TOWN'],
      ['b', 'INACTIVE_ZONE'],
    ]);
  });
});

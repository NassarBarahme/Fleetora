import { describe, expect, it } from 'vitest';
import {
  localityByName,
  localityWire,
  nearestLocality,
  normalizeLocalityText,
  searchLocalities,
  type LocalityRow,
} from './locality-search.js';

const row = (
  id: string,
  nameEn: string,
  nameAr: string,
  latitude: number,
  longitude: number,
  governorate: string,
  region = 'west-bank',
): LocalityRow => ({ id, nameEn, nameAr, latitude, longitude, governorate, region });

const rows: LocalityRow[] = [
  row('jerusalem', 'Jerusalem', 'القدس', 31.778, 35.2354, 'jerusalem', 'jerusalem'),
  row('ramallah', 'Ramallah', 'رام الله', 31.9038, 35.2034, 'ramallah'),
  row('al-bireh', 'Al-Bireh', 'البيرة', 31.91, 35.216, 'ramallah'),
  row('nablus', 'Nablus', 'نابلس', 32.2211, 35.2544, 'nablus'),
  row('hebron', 'Hebron', 'الخليل', 31.5326, 35.0998, 'hebron'),
  row('jericho', 'Jericho', 'أريحا', 31.8667, 35.45, 'jericho'),
  row('qalqilya', 'Qalqilya', 'قلقيلية', 32.19, 34.97, 'qalqilya'),
  row('gaza', 'Gaza', 'غزة', 31.5017, 34.4668, 'gaza', 'gaza'),
  row('khan-yunis', 'Khan Yunis', 'خان يونس', 31.3462, 34.3063, 'khan-yunis', 'gaza'),
];

describe('OD-105 locality search', () => {
  it('folds Arabic variants, diacritics, tatweel, digits, apostrophes and case', () => {
    expect(normalizeLocalityText('أريحا')).toBe('اريحا');
    expect(normalizeLocalityText('قـــلقيلية')).toBe('قلقيليه');
    expect(normalizeLocalityText('مُصْطَفى')).toBe('مصطفي');
    expect(normalizeLocalityText('  Beit   SAHOUR ')).toBe('beit sahour');
    expect(normalizeLocalityText("Shu'fat")).toBe('shu fat');
    expect(normalizeLocalityText('٣١')).toBe('31');
  });
  it('ranks Arabic variants, English and partial words without the article', () => {
    expect(searchLocalities(rows, 'رام الله')[0]?.id).toBe('ramallah');
    expect(searchLocalities(rows, 'اريحا')[0]?.id).toBe('jericho');
    expect(searchLocalities(rows, 'خليل')[0]?.id).toBe('hebron');
    expect(searchLocalities(rows, 'nablus')[0]?.id).toBe('nablus');
    expect(searchLocalities(rows, 'khan')[0]?.id).toBe('khan-yunis');
    expect(searchLocalities(rows, 'bireh')[0]?.id).toBe('al-bireh');
    expect(searchLocalities(rows, 'zzzz')).toEqual([]);
  });
  it('returns at most ten major cities for an empty query and honours the limit', () => {
    const defaults = searchLocalities(rows, '   ');
    expect(defaults.map((item) => item.id)).toEqual([
      'jerusalem',
      'ramallah',
      'nablus',
      'hebron',
      'gaza',
      'qalqilya',
      'jericho',
    ]);
    expect(searchLocalities(rows, 'a', 2)).toHaveLength(2);
  });
  it('finds the nearest town within 25 km and nothing farther away', () => {
    expect(nearestLocality(rows, { latitude: 31.904, longitude: 35.203 })?.row.id).toBe('ramallah');
    expect(nearestLocality(rows, { latitude: 31.502, longitude: 34.467 })?.row.id).toBe('gaza');
    expect(nearestLocality(rows, { latitude: 31.904, longitude: 35.203 })?.distanceKm).toBeLessThan(1);
    expect(nearestLocality(rows, { latitude: 48.85, longitude: 2.35 })).toBeNull();
    expect(nearestLocality([], { latitude: 31.9, longitude: 35.2 })).toBeNull();
  });
  it('resolves stored Arabic or English labels and ignores unlisted text', () => {
    expect(localityByName(rows, 'Ramallah')?.id).toBe('ramallah');
    expect(localityByName(rows, 'رام الله')?.id).toBe('ramallah');
    expect(localityByName(rows, 'اريحا')?.id).toBe('jericho');
    expect(localityByName(rows, 'Unlisted village')).toBeNull();
    expect(localityByName(rows, '  ')).toBeNull();
  });
  it('serializes localized governorate names without extra fields', () => {
    expect(localityWire(rows[1])).toEqual({
      id: 'ramallah',
      nameAr: 'رام الله',
      nameEn: 'Ramallah',
      governorate: 'ramallah',
      governorateAr: 'رام الله والبيرة',
      governorateEn: 'Ramallah & Al-Bireh',
      region: 'west-bank',
      latitude: 31.9038,
      longitude: 35.2034,
    });
  });
});

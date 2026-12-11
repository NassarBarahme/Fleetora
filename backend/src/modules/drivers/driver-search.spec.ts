import { describe, expect, it } from 'vitest';
import { driverSearch, NO_SEARCH } from './driver-search.js';

describe('driverSearch (DRIVER_API_V1 v1.1 search)', () => {
  it('is empty without a query', () => {
    expect(driverSearch(undefined)).toEqual(NO_SEARCH);
    expect(driverSearch('   ')).toEqual(NO_SEARCH);
  });

  it('compacts tracking numbers in any form, legacy FL- included', () => {
    expect(driverSearch('544 860 4107').compact).toBe('5448604107');
    expect(driverSearch('544860').compact).toBe('544860');
    expect(driverSearch('FL-19F4').compact).toBe('fl19f4');
    expect(driverSearch('٥٤٤ ٨٦٠').compact).toBe('544860');
  });

  it('folds Arabic letter variants and tashkeel like the lookup search', () => {
    expect(driverSearch('أحمَد  مُحمّد').words).toBe('احمد محمد');
    expect(driverSearch('فاطمة').words).toBe('فاطمه');
    expect(driverSearch('Rafidia').words).toBe('rafidia');
  });

  it('offers a phone suffix only for phone-like values of at least 4 digits', () => {
    expect(driverSearch('3456')).toMatchObject({ phone: '3456', national: '' });
    expect(driverSearch('345')).toMatchObject({ phone: '', national: '' });
    expect(driverSearch('059 912 3456')).toMatchObject({
      phone: '0599123456',
      national: '599123456',
    });
    expect(driverSearch('+970599123456').phone).toBe('970599123456');
    expect(driverSearch('FL-1234').phone).toBe('');
    expect(driverSearch('٣٤٥٦').phone).toBe('3456');
  });
});

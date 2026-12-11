import { describe, expect, it } from 'vitest';
import { generateTrackingNumber } from '../../common/tracking-number.js';
import { custodyTrackingInput } from './driver-custody-input.js';

/** OD-230: the tracking input a driver types or a scanner reads (OD-27, OD-168). */
describe('custodyTrackingInput', () => {
  const valid = generateTrackingNumber(() => 544860410);

  it('accepts a valid 10-digit number with or without spaces and dashes', () => {
    expect(valid).toBe('5448604107');
    for (const raw of [valid, '544 860 4107', '544-860-4107', ' 544 - 860 - 4107 ', '544‒860–4107'])
      expect(custodyTrackingInput(raw), raw).toEqual({ kind: 'NUMBER', value: valid });
  });

  it('accepts Arabic-Indic and Persian digits', () => {
    expect(custodyTrackingInput('٥٤٤ ٨٦٠ ٤١٠٧')).toEqual({ kind: 'NUMBER', value: valid });
    expect(custodyTrackingInput('۵۴۴۸۶۰۴۱۰۷')).toEqual({ kind: 'NUMBER', value: valid });
  });

  it('refuses a wrong check digit, a transposition, a wrong length and a leading zero', () => {
    for (const raw of ['5448604108', '4548604107', '544860410', '54486041070', '0448604107', ''])
      expect(custodyTrackingInput(raw), raw).toBeNull();
  });

  it('accepts legacy FL- numbers case-insensitively, folded without spaces and dashes', () => {
    for (const raw of ['FL-19F4', 'fl-19f4', 'FL 19F4', 'FL19F4', ' fl - 19 - f4 '])
      expect(custodyTrackingInput(raw), raw).toEqual({ kind: 'LEGACY', value: 'FL19F4' });
  });

  it('refuses anything else, including bare prefixes and other text', () => {
    for (const raw of ['FL-', 'FL', 'XL-19F4', 'FL-19F4%', 'FL_19F4', 'ABC', 'FL-' + 'A'.repeat(41)])
      expect(custodyTrackingInput(raw), raw).toBeNull();
  });
});

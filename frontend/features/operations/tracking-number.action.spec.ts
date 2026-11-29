import { expect, test } from '@playwright/test';
import { formatTrackingNumber, normalizeTrackingNumber, validTrackingEntry } from '@/lib/tracking-number';
test('OD-27 grouped Latin tracking display preserves legacy references and validates manual checksums', () => {
  expect(formatTrackingNumber('4827391055')).toBe('482 739 1055');
  expect(formatTrackingNumber('FL-ABC')).toBe('FL-ABC');
  expect(normalizeTrackingNumber('٤٨٢ ٧٣٩ ١٠٥٥')).toBe('4827391055');
  expect(validTrackingEntry('482 739 1055')).toBe(true);
  expect(validTrackingEntry('4827391056')).toBe(false);
  expect(validTrackingEntry('0000000000')).toBe(false);
  expect(validTrackingEntry('1055')).toBe(true);
  expect(validTrackingEntry('FL-ABC')).toBe(true);
});

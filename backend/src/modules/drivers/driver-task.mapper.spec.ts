import { Temporal } from 'temporal-polyfill';
import { describe, expect, it } from 'vitest';
import { toDriverTask, type DriverTaskRow } from './driver-task.mapper.js';

const row = (fields: Partial<DriverTaskRow> = {}): DriverTaskRow => ({
  id: '6f1c2a4e-1b7e-4c55-9d1e-2f3a4b5c6d7e',
  trackingNumber: '1234567897',
  status: 'ASSIGNED',
  priority: 'NORMAL',
  recipientName: 'Fictional recipient',
  recipientPhone: '+970599123456',
  secondaryPhone: null,
  destination: 'Nablus',
  destinationLocality: null,
  destinationArea: null,
  destinationLandmark: null,
  latitude: null,
  longitude: null,
  codMinor: 0n,
  deliveryFeeMinor: 0n,
  serviceFeeMinor: 0n,
  feePayer: 'MERCHANT',
  pricingMode: 'LEGACY',
  currency: 'ILS',
  attemptCount: 0,
  scheduledAt: null,
  revision: 1,
  ...fields,
});

describe('DRIVER_API_V1 §3.2 Task serialization', () => {
  it('amountToCollect uses collectionTotal(): customer-paid fees count only for LEGACY', () => {
    const fees = { codMinor: 10000n, deliveryFeeMinor: 1500n, serviceFeeMinor: 200n };
    expect(toDriverTask(row({ ...fees, feePayer: 'CUSTOMER' })).amountToCollect).toBe('117.00');
    expect(toDriverTask(row({ ...fees, feePayer: 'MERCHANT' })).amountToCollect).toBe('100.00');
    expect(
      toDriverTask(row({ codMinor: 15000n, deliveryFeeMinor: 2000n, feePayer: 'MERCHANT', pricingMode: 'FINAL_INCLUSIVE' })).amountToCollect,
    ).toBe('150.00');
    expect(toDriverTask(row()).amountToCollect).toBe('0.00');
  });

  it('formats with the company currency precision (JOD 3 decimals)', () => {
    expect(toDriverTask(row({ codMinor: 5250n, currency: 'JOD' }))).toMatchObject({ amountToCollect: '5.250', currency: 'JOD' });
  });

  it('maps the parcel to the contract, with ISO-8601 UTC dates and the DELIVERY kind', () => {
    const task = toDriverTask(row({ scheduledAt: Temporal.Instant.from('2026-12-07T10:00:00Z'), priority: 'URGENT', revision: 4 }));
    expect(task).toEqual({
      parcelId: '6f1c2a4e-1b7e-4c55-9d1e-2f3a4b5c6d7e',
      kind: 'DELIVERY',
      trackingNumber: '1234567897',
      status: 'ASSIGNED',
      priority: 'URGENT',
      recipientName: 'Fictional recipient',
      recipientPhone: '+970599123456',
      secondaryPhone: null,
      destination: 'Nablus',
      destinationLocality: null,
      destinationArea: null,
      destinationLandmark: null,
      latitude: null,
      longitude: null,
      amountToCollect: '0.00',
      currency: 'ILS',
      attemptCount: 0,
      scheduledAt: '2026-12-07T10:00:00Z',
      revision: 4,
    });
  });

  it('never exposes fees, pricing or ownership fields', () => {
    const keys = Object.keys(toDriverTask(row({ feePayer: 'CUSTOMER', deliveryFeeMinor: 1500n })));
    for (const hidden of ['deliveryFeeMinor', 'serviceFeeMinor', 'feePayer', 'pricingMode', 'codMinor', 'id'])
      expect(keys).not.toContain(hidden);
  });
});

import { describe, expect, it } from 'vitest';
import { TRANSITIONS } from '../modules/parcels/parcel-domain.js';
import { normalizeDriverPhone } from '../modules/drivers/driver-phone.js';
import {
  DEMO_COMPANY,
  DEMO_DRIVERS,
  DEMO_MERCHANTS,
  DEMO_STAFF,
  DEMO_VEHICLES,
  DEMO_ZONES,
  REACHABLE_STATUSES,
  UNREACHABLE_LEGACY_STATUSES,
  demoBatches,
  parcelPath,
} from './demo-plan.js';

const arabic = /^[؀-ۿ\s]+$/;
const batches = demoBatches();
const parcels = batches.flatMap((batch) =>
  batch.parcels.map((parcel) => ({ batch, parcel })),
);
const finalStatus = (path: readonly string[]) => path.at(-1) ?? 'CREATED';

describe('demo dataset plan', () => {
  it('keeps merchant pickup cities consistent and includes an active merchant without parcels', () => {
    for (const merchant of DEMO_MERCHANTS)
      expect(merchant.pickupAddress.startsWith(`${merchant.city}،`)).toBe(true);
    const used = new Set(batches.map((batch) => batch.merchant));
    expect(DEMO_MERCHANTS.some((merchant, index) => merchant.activation === 'ACTIVE' && !used.has(index))).toBe(true);
  });
  it('describes DEMO-Company in Nablus with the requested people and fleet', () => {
    expect(DEMO_COMPANY.name).toBe('DEMO-Company');
    expect(DEMO_COMPANY.currency).toBe('ILS');
    expect(DEMO_COMPANY.headquarters.locality).toBe('نابلس');
    expect(DEMO_STAFF.map((s) => s.role).sort()).toEqual([
      'ACCOUNTANT',
      'OPERATIONS',
    ]);
    expect(DEMO_DRIVERS).toHaveLength(4);
    expect(DEMO_VEHICLES).toHaveLength(3);
    for (const driver of DEMO_DRIVERS) {
      expect(driver.name).toMatch(arabic);
      expect(normalizeDriverPhone(driver.phone)).toMatch(/^\+9705[69]\d{7}$/);
    }
  });

  it('mixes merchant activation states', () => {
    expect(DEMO_MERCHANTS).toHaveLength(7);
    expect(DEMO_MERCHANTS.map((m) => m.activation).sort()).toEqual([
      'ACTIVE',
      'ACTIVE',
      'ACTIVE',
      'ACTIVE',
      'ACTIVE',
      'PENDING',
      'PENDING_INVITED',
    ]);
    for (const merchant of DEMO_MERCHANTS) {
      expect(merchant.name).toMatch(arabic);
      expect(DEMO_ZONES.map((z) => z.city)).toContain(merchant.city);
    }
  });

  it('creates about sixty parcels only for active merchants', () => {
    expect(parcels.length).toBeGreaterThanOrEqual(55);
    expect(parcels.length).toBeLessThanOrEqual(65);
    for (const { batch } of parcels)
      expect(DEMO_MERCHANTS[batch.merchant]?.activation).toBe('ACTIVE');
    const references = parcels.map(({ parcel }) => parcel.reference);
    expect(new Set(references).size).toBe(references.length);
  });

  it('covers every reachable status and none of the legacy ones', () => {
    const statuses = new Set(
      parcels.map(({ batch, parcel }) =>
        finalStatus(parcelPath(batch, parcel)),
      ),
    );
    expect([...statuses].sort()).toEqual([...REACHABLE_STATUSES].sort());
    for (const legacy of UNREACHABLE_LEGACY_STATUSES)
      expect(statuses.has(legacy)).toBe(false);
    expect(REACHABLE_STATUSES).toHaveLength(11);
  });

  it('only uses transitions the domain allows', () => {
    for (const { batch, parcel } of parcels) {
      const path = parcelPath(batch, parcel);
      let current = 'CREATED';
      let steps = path;
      if (batch.pickup && path.length > 0) {
        // The pickup receipt action places received parcels (MerchantPickupsService.receive).
        expect(batch.pickup.stage).toBe('RECEIVED');
        expect(path[0]).toBe(
          batch.pickup.method === 'WAREHOUSE_DROPOFF'
            ? 'AT_WAREHOUSE'
            : 'RECEIVED_FROM_MERCHANT',
        );
        current = path[0]!;
        steps = path.slice(1);
      }
      if (batch.pickup && batch.pickup.stage !== 'RECEIVED')
        expect(path).toEqual([]);
      for (const next of steps) {
        expect(TRANSITIONS[current]).toContain(next);
        current = next;
      }
    }
  });

  it('spreads batches across all of the last 14 days', () => {
    expect(new Set(batches.map((b) => b.daysAgo))).toEqual(
      new Set(Array.from({ length: 14 }, (_, day) => day)),
    );
    const anchors = batches.map((b) => `${b.daysAgo}:${b.hoursEarlier}`);
    expect(new Set(anchors).size).toBe(anchors.length);
    for (const batch of batches) {
      expect(batch.hoursEarlier).toBeGreaterThanOrEqual(1);
      expect(batch.hoursEarlier).toBeLessThanOrEqual(12);
    }
  });

  it("puts today's active work in day 0", () => {
    const today = batches.filter((b) => b.daysAgo === 0);
    const statuses = new Set(
      today.flatMap((b) => b.parcels.map((p) => finalStatus(parcelPath(b, p)))),
    );
    for (const status of ['CREATED', 'ASSIGNED', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY'])
      expect(statuses).toContain(status);
    expect(today.some((b) => b.pickup?.stage === 'REQUESTED')).toBe(true);
    expect(today.flatMap((b) => b.parcels).length).toBeGreaterThanOrEqual(8);
  });

  it('includes pickup requests in several stages, failed deliveries and returns', () => {
    const stages = new Set(batches.map((b) => b.pickup?.stage).filter(Boolean));
    expect(stages).toEqual(
      new Set(['REQUESTED', 'PROPOSED', 'CONFIRMED', 'RECEIVED']),
    );
    const methods = new Set(batches.map((b) => b.pickup?.method).filter(Boolean));
    expect(methods).toEqual(new Set(['COMPANY_PICKUP', 'WAREHOUSE_DROPOFF']));
    const paths = parcels.map(({ batch, parcel }) => parcelPath(batch, parcel));
    expect(paths.filter((p) => p.includes('FAILED_DELIVERY')).length).toBeGreaterThanOrEqual(8);
    expect(paths.filter((p) => p.includes('RETURN_IN_PROGRESS')).length).toBeGreaterThanOrEqual(5);
  });

  it('uses realistic ILS cash-on-delivery amounts on most parcels', () => {
    const cod = parcels.filter(({ parcel }) => parcel.amount !== '0.00');
    expect(cod.length / parcels.length).toBeGreaterThan(0.75);
    for (const { parcel } of cod) {
      expect(parcel.amount).toMatch(/^\d{2,3}\.(00|50)$/);
      expect(Number(parcel.amount)).toBeGreaterThanOrEqual(30);
      expect(Number(parcel.amount)).toBeLessThanOrEqual(950);
    }
    for (const { parcel } of parcels)
      if (parcel.collect) expect(parcel.amount).not.toBe('0.00');
  });

  it('uses Palestinian Arabic recipients, phones and delivery cities', () => {
    const cities = new Set(DEMO_ZONES.map((z) => z.city));
    for (const { parcel } of parcels) {
      expect(parcel.recipientName).toMatch(arabic);
      expect(parcel.recipientPhone).toMatch(/^\+9705[69]\d{7}$/);
      expect(cities.has(parcel.city)).toBe(true);
      expect(parcel.destination).toMatch(/[؀-ۿ]/);
    }
    expect(new Set(parcels.map(({ parcel }) => parcel.city)).size).toBeGreaterThanOrEqual(5);
  });

  it('collects cash only for delivered COD parcels and remits only collected ones', () => {
    for (const { batch, parcel } of parcels) {
      if (parcel.collect)
        expect(finalStatus(parcelPath(batch, parcel))).toBe('DELIVERED');
      if (parcel.remit) expect(parcel.collect).toBe(true);
    }
    expect(parcels.some(({ parcel }) => parcel.remit)).toBe(true);
    expect(
      parcels.some(
        ({ batch, parcel }) =>
          finalStatus(parcelPath(batch, parcel)) === 'DELIVERED' &&
          parcel.amount !== '0.00' &&
          !parcel.collect,
      ),
    ).toBe(true);
  });
});

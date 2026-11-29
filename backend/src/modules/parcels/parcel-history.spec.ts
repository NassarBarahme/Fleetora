import { describe, expect, it } from 'vitest';
import {
  historyChanges,
  presentHistory,
  type HistoryActor,
  type HistoryRow,
} from './parcel-history.js';

const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const actorId = '20000000-0000-4000-8000-000000000001';
const actors = new Map<string, HistoryActor>([
  [actorId, { name: 'Fixture Operator', role: 'OPERATIONS' }],
]);
let sequence = 0;
function row(event: string, extra: Partial<HistoryRow> = {}): HistoryRow {
  sequence += 1;
  return {
    id: `30000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`,
    shipmentId: '40000000-0000-4000-8000-000000000001',
    event,
    actorId,
    oldWorkerId: null,
    newWorkerId: null,
    oldWorkerName: null,
    newWorkerName: null,
    fromStatus: 'CREATED',
    toStatus: 'CREATED',
    note: null,
    custody: 'MERCHANT',
    locationLabel: null,
    occurredAt: '2026-11-28T10:00:00Z',
    ...extra,
  };
}
// A legacy merchant edit stored full wire snapshots, including pricing internals.
const legacySnapshot = (destination: string, amount: string) => ({
  id: '40000000-0000-4000-8000-000000000001',
  companyId: '50000000-0000-4000-8000-000000000001',
  merchantId: '60000000-0000-4000-8000-000000000001',
  pricingPlanId: '70000000-0000-4000-8000-000000000001',
  pricingPlanVersion: 'f'.repeat(64),
  deliveryZoneId: '80000000-0000-4000-8000-000000000001',
  baseDeliveryFeeMinor: '15.00',
  discountMinor: '0.00',
  promotionDiscountMinor: '0.00',
  responsibleActorId: actorId,
  destination,
  finalCustomerAmount: amount,
  recipientName: 'Fixture recipient',
  pieces: 1,
});

describe('parcel history presentation DTO', () => {
  it('never exposes raw notes, snapshots, actor IDs or pricing internals', () => {
    const rows = [
      row('MERCHANT_PARCEL_EDITED', {
        note: JSON.stringify({
          before: legacySnapshot('Old address', '150.00'),
          after: legacySnapshot('New address', '180.00'),
          reason: 'Merchant parcel amendment',
        }),
      }),
      row('MERCHANT_PARCEL_CREATED', {
        note: JSON.stringify({ before: null, after: legacySnapshot('A', '1.00') }),
      }),
      row('MERCHANT_AMEND_REQUESTED', {
        note: JSON.stringify({ requestId: actorId, reason: 'Recipient moved' }),
      }),
      row('MERCHANT_REQUEST_APPROVED', {
        note: JSON.stringify({
          requestId: actorId,
          reason: 'Company approved',
          previous: legacySnapshot('Old', '1.00'),
          proposed: { pricingVersion: 'a'.repeat(64) },
        }),
      }),
      row('PICKUP_REQUESTED', { note: '90000000-0000-4000-8000-000000000001' }),
      row('UNKNOWN_FUTURE_EVENT', { note: '{"secret":"value"}' }),
    ];
    const items = presentHistory(rows, actors);
    const serialized = JSON.stringify(items);
    for (const item of items) {
      expect(Object.keys(item)).not.toEqual(
        expect.arrayContaining(['actorId', 'companyId']),
      );
      expect(item).not.toHaveProperty('actorId');
      expect(item).not.toHaveProperty('oldWorkerId');
      expect(item).not.toHaveProperty('newWorkerId');
    }
    for (const leaked of [
      'pricingPlan',
      'pricingVersion',
      'Minor',
      'deliveryZoneId',
      'requestId',
      'responsibleActorId',
      '"before"',
      '"after"',
      'secret',
    ])
      expect(serialized).not.toContain(leaked);
    // Only the parcel and event identities remain; no actor/company/plan UUIDs.
    const ids = new Set(items.flatMap((item) => [item.id, item.shipmentId]));
    expect(
      (serialized.match(new RegExp(uuid, 'gi')) ?? []).every((id) => ids.has(id)),
    ).toBe(true);
  });

  it('resolves actors to display name and role, falling back to System', () => {
    const [known, system, foreign] = presentHistory(
      [
        row('PARCEL_CREATED'),
        row('STATUS_CHANGED', { actorId: null }),
        row('STATUS_CHANGED', { actorId: '20000000-0000-4000-8000-00000000ffff' }),
      ],
      actors,
    );
    expect(known.actor).toEqual({ name: 'Fixture Operator', role: 'OPERATIONS' });
    expect(system.actor).toBeNull();
    expect(foreign.actor).toBeNull();
  });

  it('reports only changed user-facing fields for edits, from new and legacy notes', () => {
    const [legacy, current, empty] = presentHistory(
      [
        row('MERCHANT_PARCEL_EDITED', {
          note: JSON.stringify({
            before: legacySnapshot('Old address', '150.00'),
            after: legacySnapshot('New address', '180.00'),
          }),
        }),
        row('PARCEL_EDITED', {
          note: JSON.stringify({
            changes: [
              { field: 'recipientPhone', from: '0599000001', to: '0599000002' },
              { field: 'pricingPlanId', from: 'x', to: 'y' },
            ],
          }),
        }),
        row('PARCEL_EDITED'),
      ],
      actors,
    );
    expect(legacy.changes).toEqual([
      { field: 'destination', from: 'Old address', to: 'New address' },
      { field: 'finalCustomerAmount', from: '150.00', to: '180.00' },
    ]);
    expect(current.changes).toEqual([
      { field: 'recipientPhone', from: '0599000001', to: '0599000002' },
    ]);
    expect(empty.changes).toEqual([]);
  });

  it('maps reasons and human notes per event type', () => {
    const [failed, returned, moved, assigned, custody, cancelled, requested] =
      presentHistory(
        [
          row('STATUS_CHANGED', {
            fromStatus: 'OUT_FOR_DELIVERY',
            toStatus: 'FAILED_DELIVERY',
            note: 'Customer unreachable',
          }),
          row('STATUS_CHANGED', {
            fromStatus: 'AT_WAREHOUSE',
            toStatus: 'RETURN_IN_PROGRESS',
            note: 'CUSTOMER_REFUSED',
          }),
          row('STATUS_CHANGED', {
            fromStatus: 'CREATED',
            toStatus: 'RECEIVED_FROM_MERCHANT',
            note: 'Front desk',
          }),
          row('DRIVER_ASSIGNED', {
            oldWorkerName: 'First driver',
            newWorkerName: 'Second driver',
            oldWorkerId: actorId,
            newWorkerId: actorId,
          }),
          row('CUSTODY_RECORDED', { custody: 'WAREHOUSE', note: 'Shelf 4' }),
          row('MERCHANT_PARCEL_CANCELLED', { note: 'Order withdrawn' }),
          row('MERCHANT_CANCEL_REQUESTED', {
            note: JSON.stringify({ requestId: actorId, reason: 'Duplicate order' }),
          }),
        ],
        actors,
      );
    expect(failed).toMatchObject({ reason: 'Customer unreachable', note: null });
    expect(returned).toMatchObject({ reason: 'CUSTOMER_REFUSED', note: null });
    expect(moved).toMatchObject({ reason: null, note: 'Front desk' });
    expect(assigned).toMatchObject({
      oldWorkerName: 'First driver',
      newWorkerName: 'Second driver',
    });
    expect(custody).toMatchObject({ custody: 'WAREHOUSE', note: 'Shelf 4' });
    expect(cancelled).toMatchObject({ reason: 'Order withdrawn', note: null });
    expect(requested).toMatchObject({ reason: 'Duplicate order', note: null });
  });

  it('computes changes only across the user-facing allowlist', () => {
    expect(
      historyChanges(
        { destination: 'A', pieces: 1, pricingPlanVersion: 'a', notes: null },
        { destination: 'A', pieces: 2, pricingPlanVersion: 'b', notes: 'Fragile' },
      ),
    ).toEqual([
      { field: 'pieces', from: '1', to: '2' },
      { field: 'notes', from: null, to: 'Fragile' },
    ]);
  });
});

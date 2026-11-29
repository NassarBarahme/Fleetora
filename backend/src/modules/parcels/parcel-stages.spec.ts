import { describe, expect, it } from 'vitest';
import { TRANSITIONS, capabilities } from './parcel-domain.js';
import {
  ASSIGNABLE_STATUSES,
  LEGACY_STATUSES,
  PENDING_PICKUP_STATUSES,
  REACHABLE_STATUSES,
  isImportantActivity,
  rowActions,
} from './parcel-stages.js';

describe('OD-26 parcel stage sets', () => {
  it('derives reachable statuses from transitions and lists them in stage order', () => {
    const targets = new Set(Object.values(TRANSITIONS).flat());
    const derived = Object.keys(TRANSITIONS).filter(
      (status) => status === 'CREATED' || targets.has(status),
    );
    expect([...REACHABLE_STATUSES].sort()).toEqual(derived.sort());
    expect(REACHABLE_STATUSES).toEqual([
      'CREATED', 'RECEIVED_FROM_MERCHANT', 'AT_WAREHOUSE', 'ASSIGNED',
      'OUT_FOR_DELIVERY', 'FAILED_DELIVERY', 'DELIVERED', 'RETURN_IN_PROGRESS',
      'RETURNED_TO_WAREHOUSE', 'RETURNED_TO_MERCHANT', 'CANCELLED',
    ]);
  });
  it('keeps the five unreachable legacy statuses readable but outside the reachable set', () => {
    expect([...LEGACY_STATUSES].sort()).toEqual(
      ['ON_HOLD', 'PICKED_UP', 'READY_FOR_DISPATCH', 'RESCHEDULED', 'RETURNED'],
    );
    expect([...REACHABLE_STATUSES, ...LEGACY_STATUSES].sort()).toEqual(
      Object.keys(TRANSITIONS).sort(),
    );
  });
  it('OD-30 pending pickups are REQUESTED and CONFIRMED only', () => {
    expect(PENDING_PICKUP_STATUSES).toEqual(['REQUESTED', 'CONFIRMED']);
  });
  it('matches the single-parcel assignment states', () => {
    expect(ASSIGNABLE_STATUSES).toEqual([
      'RECEIVED_FROM_MERCHANT', 'AT_WAREHOUSE', 'ASSIGNED', 'FAILED_DELIVERY',
    ]);
  });
  it('OD-31 marks failed delivery, return start, cancellation and driver change as important', () => {
    const row = (patch: object) => ({
      event: 'STATUS_CHANGED', fromStatus: 'OUT_FOR_DELIVERY', toStatus: 'OUT_FOR_DELIVERY',
      oldWorkerId: null, newWorkerId: null, ...patch,
    });
    expect(isImportantActivity(row({ toStatus: 'FAILED_DELIVERY' }))).toBe(true);
    expect(isImportantActivity(row({ event: 'RETURN_IN_PROGRESS', toStatus: 'RETURN_IN_PROGRESS' }))).toBe(true);
    expect(isImportantActivity(row({ fromStatus: 'CREATED', toStatus: 'CANCELLED' }))).toBe(true);
    expect(isImportantActivity(row({ event: 'MERCHANT_PARCEL_CANCELLED', fromStatus: 'CREATED', toStatus: 'CANCELLED' }))).toBe(true);
    expect(isImportantActivity(row({ event: 'DRIVER_ASSIGNED', fromStatus: 'AT_WAREHOUSE', toStatus: 'ASSIGNED', newWorkerId: 'd1' }))).toBe(true);
    expect(isImportantActivity(row({ event: 'DRIVER_ASSIGNED', toStatus: 'ASSIGNED', oldWorkerId: 'd1', newWorkerId: 'd2' }))).toBe(true);
    expect(isImportantActivity(row({ toStatus: 'DELIVERED' }))).toBe(false);
    expect(isImportantActivity(row({ event: 'PARCEL_EDITED', fromStatus: 'CANCELLED', toStatus: 'CANCELLED' }))).toBe(false);
    expect(isImportantActivity(row({ event: 'COD_COLLECTED', fromStatus: 'DELIVERED', toStatus: 'DELIVERED' }))).toBe(false);
  });
  it('offers row actions only for the role and status, matching details/assignment rules', () => {
    const none = { transitions: [], assign: false, startReturn: false, advanceReturn: false };
    const atWarehouse = { status: 'AT_WAREHOUSE', custody: 'WAREHOUSE', workerId: null };
    // ASSIGNED / RETURN_IN_PROGRESS use their dedicated actions, never the transition endpoint.
    expect(rowActions('COMPANY_ADMIN', atWarehouse)).toEqual({ ...none, assign: true, startReturn: true });
    expect(rowActions('OPERATIONS', { status: 'ASSIGNED', custody: 'WAREHOUSE', workerId: 'd1' })).toEqual({
      ...none, transitions: ['OUT_FOR_DELIVERY', 'AT_WAREHOUSE'], assign: true, startReturn: true,
    });
    // Reassignment needs the driver handback first.
    expect(rowActions('OPERATIONS', { status: 'OUT_FOR_DELIVERY', custody: 'DRIVER', workerId: 'd1' })).toEqual({
      ...none, transitions: ['DELIVERED', 'FAILED_DELIVERY'], startReturn: true,
    });
    // Dispatch needs a driver.
    expect(rowActions('COMPANY_ADMIN', { status: 'FAILED_DELIVERY', custody: 'WAREHOUSE', workerId: null })).toEqual({
      ...none, transitions: ['AT_WAREHOUSE'], assign: true, startReturn: true,
    });
    expect(rowActions('OPERATIONS', { status: 'DELIVERED', custody: 'CUSTOMER', workerId: 'd1' })).toEqual(none);
    expect(rowActions('ACCOUNTANT', atWarehouse)).toEqual(none);
    expect(rowActions('ACCOUNTANT', { status: 'CREATED', custody: 'MERCHANT', workerId: null })).toEqual(none);
    // Warehouse staff receive and advance returns; they never assign, cancel or start returns.
    expect(rowActions('WAREHOUSE', { status: 'RECEIVED_FROM_MERCHANT', custody: 'WAREHOUSE', workerId: null })).toEqual({ ...none, transitions: ['AT_WAREHOUSE'] });
    expect(rowActions('WAREHOUSE', { status: 'CREATED', custody: 'MERCHANT', workerId: null })).toEqual({ ...none, transitions: ['RECEIVED_FROM_MERCHANT'] });
    expect(rowActions('WAREHOUSE', { status: 'RETURN_IN_PROGRESS', custody: 'DRIVER', workerId: 'd1' })).toEqual({ ...none, advanceReturn: true });
    expect(rowActions('COMPANY_ADMIN', { status: 'CREATED', custody: 'MERCHANT', workerId: null })).toEqual({ ...none, transitions: ['RECEIVED_FROM_MERCHANT', 'CANCELLED'] });
    expect(rowActions('COMPANY_ADMIN', { status: 'ON_HOLD', custody: 'WAREHOUSE', workerId: null })).toEqual({ ...none, transitions: ['AT_WAREHOUSE'] });
    expect(capabilities('ACCOUNTANT').manageParcels).toBe(false);
  });
});

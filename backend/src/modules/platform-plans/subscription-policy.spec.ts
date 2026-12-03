import 'reflect-metadata';
import 'temporal-polyfill/full/global';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Temporal } from 'temporal-polyfill';
import { describe, expect, it } from 'vitest';
import {
  AssignPlanDto,
  LimitExceptionDto,
  RecordPaymentDto,
  RevisionDto,
  VoidPaymentDto,
} from './company-subscription.dto.js';
import {
  LIMIT_KEYS,
  assertAssignmentEnd,
  assertExceptionEnd,
  assertRaises,
  effectiveLimits,
  exceptionState,
  paymentMinor,
  paymentPeriod,
  subscriptionToday,
  systemAssignment,
} from './subscription-policy.js';

const plan = { maxDrivers: 5, maxStaffUsers: 3, maxMerchants: null, maxParcelsPerMonth: 1000 };
const today = '2026-12-01';
const open = (limitKey: string, value: number | null, endsOn: string | null = null) => ({ limitKey, value, endsOn, removedAt: null });
async function errors(type: new () => object, input: unknown) {
  return (await validate(plainToInstance(type, input), { whitelist: true, forbidNonWhitelisted: true }))
    .map((error) => error.property);
}

describe('OD-66 effective limits = the higher of the plan version and an active exception', () => {
  it('uses the plan value when there is no exception', () => {
    expect(effectiveLimits(plan, [], today)).toEqual(plan);
  });
  it('raises a limit with an active exception, and unlimited (null) wins', () => {
    expect(effectiveLimits(plan, [open('maxDrivers', 12), open('maxParcelsPerMonth', null)], today))
      .toEqual({ ...plan, maxDrivers: 12, maxParcelsPerMonth: null });
  });
  it('never lowers a later plan upgrade: an old exception below the new plan value is ignored', () => {
    expect(effectiveLimits({ ...plan, maxDrivers: 20 }, [open('maxDrivers', 12)], today).maxDrivers).toBe(20);
  });
  it('keeps unlimited plan limits unlimited', () => {
    expect(effectiveLimits(plan, [open('maxMerchants', 50)], today).maxMerchants).toBeNull();
  });
  it('ignores removed exceptions and exceptions whose end date has passed (Hebron day)', () => {
    const removed = { ...open('maxDrivers', 12), removedAt: Temporal.Now.instant() };
    expect(effectiveLimits(plan, [removed], today).maxDrivers).toBe(5);
    expect(effectiveLimits(plan, [open('maxDrivers', 12, '2026-11-30')], today).maxDrivers).toBe(5);
    expect(effectiveLimits(plan, [open('maxDrivers', 12, today)], today).maxDrivers).toBe(12);
  });
  it('labels exception state for the history list', () => {
    expect(exceptionState(open('maxDrivers', 12), today)).toBe('ACTIVE');
    expect(exceptionState(open('maxDrivers', 12, '2026-11-30'), today)).toBe('ENDED');
    expect(exceptionState({ ...open('maxDrivers', 12), removedAt: Temporal.Now.instant() }, today)).toBe('REMOVED');
  });
});

describe('OD-66 exceptions only raise a limit', () => {
  it('accepts a higher value or unlimited', () => {
    expect(() => assertRaises(5, 6)).not.toThrow();
    expect(() => assertRaises(5, null)).not.toThrow();
    expect(() => assertRaises(0, 1)).not.toThrow();
  });
  it('rejects an equal or lower value and any exception to an unlimited plan limit', () => {
    expect(() => assertRaises(5, 5)).toThrow(BadRequestException);
    expect(() => assertRaises(5, 4)).toThrow('An exception can only raise a limit');
    expect(() => assertRaises(null, 100)).toThrow('This limit is already unlimited');
    expect(() => assertRaises(null, null)).toThrow(BadRequestException);
  });
  it('rejects an exception end date before today', () => {
    expect(() => assertExceptionEnd('2026-11-30', today)).toThrow(BadRequestException);
    expect(() => assertExceptionEnd(today, today)).not.toThrow();
    expect(() => assertExceptionEnd(null, today)).not.toThrow();
  });
  it('covers exactly the four OD-60 limits', () => {
    expect(LIMIT_KEYS).toEqual(['maxDrivers', 'maxStaffUsers', 'maxMerchants', 'maxParcelsPerMonth']);
  });
});

describe('OD-62/OD-64/OD-65 assignment dates', () => {
  it('starts today in Asia/Hebron', () => {
    // 22:30 UTC on 30 Nov is already 1 Dec in Hebron.
    expect(subscriptionToday(Temporal.Instant.from('2026-11-30T22:30:00Z'))).toBe('2026-12-01');
  });
  it('allows no end or an end date from today', () => {
    expect(() => assertAssignmentEnd(null, false, today)).not.toThrow();
    expect(() => assertAssignmentEnd(today, false, today)).not.toThrow();
    expect(() => assertAssignmentEnd('2026-11-30', false, today)).toThrow('End date must be today or later');
  });
  it('rejects any end date for Legacy', () => {
    expect(() => assertAssignmentEnd('2027-01-01', true, today)).toThrow('Legacy has no end date');
    expect(() => assertAssignmentEnd(null, true, today)).not.toThrow();
  });
});

describe('OD-18/OD-63 payments', () => {
  it('stores the amount as BigInt minor units of the chosen currency', () => {
    expect(paymentMinor('150.50', 'ILS')).toBe(15050n);
    expect(paymentMinor('1.234', 'JOD')).toBe(1234n);
    expect(paymentMinor('99999999999999.99', 'USD')).toBe(9999999999999999n);
  });
  it('rejects zero, negative, malformed or too-precise amounts and unsupported currencies', () => {
    for (const [value, currency] of [['0', 'ILS'], ['0.00', 'USD'], ['-5', 'ILS'], ['1.234', 'ILS'], ['1e3', 'ILS'], ['', 'EUR'], ['10', 'GBP']])
      expect(() => paymentMinor(value, currency), `${value} ${currency}`).toThrow(BadRequestException);
  });
  it('requires a valid period with from on or before to', () => {
    expect(paymentPeriod('2026-12-01', '2026-12-31')).toEqual({ periodFrom: '2026-12-01', periodTo: '2026-12-31' });
    expect(paymentPeriod(today, today)).toEqual({ periodFrom: today, periodTo: today });
    expect(() => paymentPeriod('2026-12-31', '2026-12-01')).toThrow('Invalid payment period');
    expect(() => paymentPeriod('2026-02-30', '2026-03-01')).toThrow('Invalid payment period');
  });
});

describe('request bodies', () => {
  it('assignment: plan id, optional end date, reason and the expected current assignment', async () => {
    const plan = '10000000-0000-4000-8000-000000000001';
    expect(await errors(AssignPlanDto, { planId: plan, reason: 'Upgrade', expectedSequence: 1 })).toEqual([]);
    expect(await errors(AssignPlanDto, { planId: plan, endsOn: '2027-01-01', reason: 'Upgrade', expectedSequence: 1 })).toEqual([]);
    expect(await errors(AssignPlanDto, { planId: 'x', endsOn: '01/01/2027', reason: ' ', expectedSequence: 0 }))
      .toEqual(expect.arrayContaining(['planId', 'endsOn', 'reason', 'expectedSequence']));
    expect(await errors(AssignPlanDto, { planId: plan, reason: 'r', expectedSequence: 1, startsOn: '2026-01-01' })).toContain('startsOn');
  });
  it('exception: one of the four limits, whole number or null, reason, optional end', async () => {
    expect(await errors(LimitExceptionDto, { limitKey: 'maxDrivers', value: 10, reason: 'Pilot' })).toEqual([]);
    expect(await errors(LimitExceptionDto, { limitKey: 'maxDrivers', value: null, reason: 'Pilot', endsOn: '2027-01-01' })).toEqual([]);
    expect(await errors(LimitExceptionDto, { limitKey: 'storage', value: 1.5, reason: '' }))
      .toEqual(expect.arrayContaining(['limitKey', 'value', 'reason']));
  });
  it('payment: period, decimal amount string, supported currency, optional note', async () => {
    expect(await errors(RecordPaymentDto, { periodFrom: '2026-12-01', periodTo: '2026-12-31', amount: '150.00', currency: 'ILS' })).toEqual([]);
    expect(await errors(RecordPaymentDto, { periodFrom: 'x', periodTo: '2026-12-31', amount: 150, currency: 'GBP', note: 'n'.repeat(501) }))
      .toEqual(expect.arrayContaining(['periodFrom', 'amount', 'currency', 'note']));
  });
  it('void and removal require a revision; void also requires a reason', async () => {
    expect(await errors(RevisionDto, { revision: 1 })).toEqual([]);
    expect(await errors(VoidPaymentDto, { revision: 1, reason: 'Duplicate entry' })).toEqual([]);
    expect((await errors(VoidPaymentDto, { revision: 0, reason: ' ' })).sort()).toEqual(['reason', 'revision']);
  });
});

describe('OD-78 follow-up: system assignment entries are derived, never stored', () => {
  it('an assignment without an actor is a system entry; any actor makes it a person\'s entry', () => {
    expect(systemAssignment(null)).toBe(true);
    expect(systemAssignment('10000000-0000-4000-8000-000000000001')).toBe(false);
  });
});

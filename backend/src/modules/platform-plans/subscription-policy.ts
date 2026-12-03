import { BadRequestException } from '@nestjs/common';
import { Temporal } from 'temporal-polyfill';
import { businessDate } from '../../common/business-time.js';
import { money } from '../parcels/parcel-domain.js';

/** OD-60: the four plan limits; NULL means unlimited. */
export const LIMIT_KEYS = ['maxDrivers', 'maxStaffUsers', 'maxMerchants', 'maxParcelsPerMonth'] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];
export type Limits = Record<LimitKey, number | null>;
/** OD-63: payment currencies; the company currency is only the default. */
export const PAYMENT_CURRENCIES = ['ILS', 'USD', 'EUR', 'JOD'] as const;
export const REASON_MAX = 500;
export const NOTE_MAX = 500;
/** Storage bound for an int4 limit; not a business limit. */
export const EXCEPTION_VALUE_MAX = 1_000_000_000;

type ExceptionLike = { limitKey: string; value: number | null; endsOn: string | null; removedAt: unknown };

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
function calendarDate(value: string): string | null {
  if (!DATE_ONLY.test(value)) return null;
  try {
    return Temporal.PlainDate.from(value, { overflow: 'reject' }).toString();
  } catch {
    return null;
  }
}

/** OD-29/OD-65: subscription dates are Asia/Hebron calendar days. */
export function subscriptionToday(now: Temporal.Instant = Temporal.Now.instant()): string {
  return businessDate(now);
}

/** BR-050/OD-66: an exception is active until removed or until its end date has passed. */
export function exceptionState(exception: ExceptionLike, today: string): 'ACTIVE' | 'ENDED' | 'REMOVED' {
  if (exception.removedAt) return 'REMOVED';
  return exception.endsOn !== null && exception.endsOn < today ? 'ENDED' : 'ACTIVE';
}

/** OD-66: the higher of the plan version value and an active exception; unlimited (null) wins. */
export function effectiveLimits(plan: Limits, exceptions: ExceptionLike[], today: string): Limits {
  const result = { ...plan };
  for (const exception of exceptions) {
    if (!(LIMIT_KEYS as readonly string[]).includes(exception.limitKey)) continue;
    if (exceptionState(exception, today) !== 'ACTIVE') continue;
    const key = exception.limitKey as LimitKey;
    const current = result[key];
    if (current === null) continue;
    result[key] = exception.value === null ? null : Math.max(current, exception.value);
  }
  return result;
}

/** OD-66: exceptions may only raise a limit (or make it unlimited). */
export function assertRaises(planValue: number | null, value: number | null) {
  if (planValue === null) throw new BadRequestException('This limit is already unlimited');
  if (value !== null && value <= planValue)
    throw new BadRequestException('An exception can only raise a limit');
}

export function assertExceptionEnd(endsOn: string | null, today: string) {
  if (endsOn !== null && endsOn < today)
    throw new BadRequestException('End date must be today or later');
}

/** OD-62/OD-64/OD-65: assignments start today; Legacy never ends; other ends are today or later. */
export function assertAssignmentEnd(endsOn: string | null, legacy: boolean, today: string) {
  if (endsOn === null) return;
  if (legacy) throw new BadRequestException('Legacy has no end date');
  if (endsOn < today) throw new BadRequestException('End date must be today or later');
}

/** OD-18/OD-63: a positive amount in BigInt minor units of the chosen currency. */
export function paymentMinor(amount: string, currency: string): bigint {
  if (!(PAYMENT_CURRENCIES as readonly string[]).includes(currency))
    throw new BadRequestException('Invalid monetary amount or currency');
  const minor = money(amount, currency);
  if (minor <= 0n) throw new BadRequestException('Invalid monetary amount or currency');
  return minor;
}

export function paymentPeriod(from: string, to: string) {
  const periodFrom = calendarDate(from), periodTo = calendarDate(to);
  if (!periodFrom || !periodTo || periodFrom > periodTo)
    throw new BadRequestException('Invalid payment period');
  return { periodFrom, periodTo };
}

/** A valid calendar date string or a 400. */
export function optionalDate(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const date = calendarDate(value);
  if (!date) throw new BadRequestException('Invalid date');
  return date;
}

/** An assignment recorded without a platform actor (the OD-57 baseline link) is a system entry; derived, never stored. */
export function systemAssignment(actorId: string | null): boolean {
  return actorId === null;
}

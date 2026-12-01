import { BadRequestException } from '@nestjs/common';
import { Temporal } from 'temporal-polyfill';

/**
 * OD-29: the single source of business day boundaries and displayed times.
 * A future per-company time zone replaces this constant, not the callers.
 */
export const BUSINESS_TIME_ZONE = 'Asia/Hebron';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Calendar date (YYYY-MM-DD) of an instant in the business time zone. */
export function businessDate(at: Temporal.Instant): string {
  return at.toZonedDateTimeISO(BUSINESS_TIME_ZONE).toPlainDate().toString();
}

/** First instant of a business calendar date (DST-aware). */
export function businessDayStart(date: string): Temporal.Instant {
  return Temporal.PlainDate.from(date, { overflow: 'reject' })
    .toZonedDateTime({ timeZone: BUSINESS_TIME_ZONE })
    .toInstant();
}

/** Last representable instant of a business calendar date (DST-aware). */
export function businessDayEnd(date: string): Temporal.Instant {
  const next = Temporal.PlainDate.from(date, { overflow: 'reject' }).add({
    days: 1,
  });
  return businessDayStart(next.toString()).subtract({ microseconds: 1 });
}

/** Shifts a business calendar date by whole days. */
export function addBusinessDays(date: string, days: number): string {
  return Temporal.PlainDate.from(date, { overflow: 'reject' })
    .add({ days })
    .toString();
}

/**
 * Filter bound: a date-only value means that business day; a full timestamp
 * is an exact instant.
 */
export function businessInstant(value: string, endOfDay = false) {
  try {
    if (DATE_ONLY.test(value))
      return endOfDay ? businessDayEnd(value) : businessDayStart(value);
    return Temporal.Instant.from(value);
  } catch {
    throw new BadRequestException('Invalid date');
  }
}

export function businessDateRange(input: { from?: string; to?: string }) {
  const from = input.from ? businessInstant(input.from) : undefined,
    to = input.to ? businessInstant(input.to, true) : undefined;
  if (from && to && Temporal.Instant.compare(from, to) > 0)
    throw new BadRequestException('Invalid date range');
  return { from, to };
}

/**
 * OD-33: a payment date. A date-only value is that business day and may not
 * be after today in the business zone; a full timestamp is an exact instant
 * allowed up to one minute of clock skew in the future.
 */
export function businessPaidAt(
  value: string,
  now: Temporal.Instant = Temporal.Now.instant(),
): Temporal.Instant {
  const at = businessInstant(value);
  const future = DATE_ONLY.test(value)
    ? Temporal.PlainDate.compare(value, businessDate(now)) > 0
    : Temporal.Instant.compare(at, now.add({ seconds: 60 })) > 0;
  if (future)
    throw new BadRequestException('Payment date cannot be in the future');
  return at;
}

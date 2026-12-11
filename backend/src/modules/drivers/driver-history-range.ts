import { BadRequestException } from '@nestjs/common';
import { Temporal } from 'temporal-polyfill';
import {
  addBusinessDays,
  businessDate,
  businessDayStart,
} from '../../common/business-time.js';

/** DRIVER_API_V1 v1.1 history window: 30 days by default, 90 at most. */
export const HISTORY_DEFAULT_DAYS = 30;
export const HISTORY_MAX_DAYS = 90;

export type BusinessWindow = {
  /** Inclusive business calendar dates (Asia/Hebron, OD-29). */
  from: string;
  to: string;
  /** Instants: first instant of `from`, first instant of the day after `to`. */
  start: Temporal.Instant;
  endExclusive: Temporal.Instant;
};

function calendarDate(value: string): Temporal.PlainDate {
  try {
    return Temporal.PlainDate.from(value, { overflow: 'reject' });
  } catch {
    throw new BadRequestException({
      message: 'Invalid date',
      code: 'INVALID_DATE',
    });
  }
}

/** One business day as an instant window (DST-aware). */
export function businessDay(date: string): BusinessWindow {
  calendarDate(date);
  return {
    from: date,
    to: date,
    start: businessDayStart(date),
    endExclusive: businessDayStart(addBusinessDays(date, 1)),
  };
}

/**
 * The history range. Missing `to` is today; missing `from` is 29 days before
 * `to` (30 days inclusive). `from` after `to` is 400 INVALID_DATE_RANGE; more
 * than 90 days inclusive is 400 HISTORY_RANGE_TOO_LARGE.
 */
export function historyRange(
  input: { from?: string; to?: string },
  now: Temporal.Instant = Temporal.Now.instant(),
): BusinessWindow {
  const to = input.to ?? businessDate(now);
  const from = input.from ?? addBusinessDays(to, -(HISTORY_DEFAULT_DAYS - 1));
  const first = calendarDate(from),
    last = calendarDate(to);
  if (Temporal.PlainDate.compare(first, last) > 0)
    throw new BadRequestException({
      message: 'from must not be after to',
      code: 'INVALID_DATE_RANGE',
    });
  const days = first.until(last, { largestUnit: 'days' }).days + 1;
  if (days > HISTORY_MAX_DAYS)
    throw new BadRequestException({
      message: `The history range is at most ${HISTORY_MAX_DAYS} days`,
      code: 'HISTORY_RANGE_TOO_LARGE',
      details: { maxDays: HISTORY_MAX_DAYS },
    });
  return {
    from,
    to,
    start: businessDayStart(from),
    endExclusive: businessDayStart(addBusinessDays(to, 1)),
  };
}

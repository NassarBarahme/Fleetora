import { normalizeLookupSearch } from '../parcels/lookup-search.js';

/** Driver API v1.1 search bounds (DRIVER_API_V1 §9.2): after trimming. */
export const DRIVER_SEARCH_MIN = 2;
export const DRIVER_SEARCH_MAX = 64;
/** A phone suffix needs at least this many digits (tasks list only). */
export const PHONE_SUFFIX_MIN = 4;

/**
 * One search query, prepared once for the SQL matchers:
 * - `words`: the query folded like normalizeLookupSearch (Arabic letter
 *   variants and tashkeel, lower case), space separated; every word must match
 *   one of the text fields.
 * - `compact`: the query lower-cased without spaces and dashes, compared with
 *   the stored tracking number folded the same way (any format, legacy FL-).
 * - `phone` / `national`: digits for a phone-suffix match, only when the query
 *   is a phone-like value; `national` drops the leading 0 of a national number.
 * Arabic-Indic and Persian digits become Latin first.
 */
export type DriverSearch = {
  words: string;
  compact: string;
  phone: string;
  national: string;
};

export const NO_SEARCH: DriverSearch = {
  words: '',
  compact: '',
  phone: '',
  national: '',
};

export function latinDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, (digit) =>
    String(digit.charCodeAt(0) - (digit <= '٩' ? 0x660 : 0x6f0)),
  );
}

export function driverSearch(q: string | undefined): DriverSearch {
  const raw = latinDigits((q ?? '').trim());
  if (!raw) return NO_SEARCH;
  const words = normalizeLookupSearch(raw).split(/\s+/).filter(Boolean).join(' ');
  const compact = raw.toLowerCase().replace(/[\s\-‐-―]/g, '');
  const phoneLike = /^\+?[0-9\s\-()]+$/.test(raw);
  const digits = phoneLike ? raw.replace(/\D/g, '') : '';
  const phone = digits.length >= PHONE_SUFFIX_MIN ? digits : '';
  const national =
    phone.startsWith('0') && phone.length >= 9 ? phone.replace(/^0+/, '') : '';
  return { words, compact, phone, national };
}

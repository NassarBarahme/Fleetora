import { normalizeTrackingNumber, trackingSearchPattern } from '../../common/tracking-number.js';
import { normalizeLookupSearch } from './lookup-search.js';

/** OD-220: rows shown per group in the header search. */
export const GLOBAL_SEARCH_LIMIT = 5;

/** The same letter folding as `normalizeLookupSearch`, written for PostgreSQL's translate and regexp_replace. */
export const SEARCH_FOLD_FROM = '\u0623\u0625\u0622\u0629\u0649';
export const SEARCH_FOLD_TO = '\u0627\u0627\u0627\u0647\u064a';
export const SEARCH_MARKS = '[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]';

export type GlobalSearchTerm = {
  /** Folded text for names. */
  term: string;
  /** Phone digits without leading zeros; empty unless the input looks like a phone number (3 digits or more). */
  phone: string;
  /** Tracking number as typed, Latin digits. */
  tracking: string;
  /** LIKE pattern for the tracking number (a 4-digit input matches the last four digits). */
  trackingPattern: string;
};

/** Returns null when there is nothing to search (under two characters), so no query runs. */
export function parseGlobalSearch(raw: string): GlobalSearchTerm | null {
  const latin = raw.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (digit) =>
    String(digit.charCodeAt(0) - (digit <= '\u0669' ? 0x660 : 0x6f0)),
  );
  const term = normalizeLookupSearch(latin).replace(/\s+/g, ' ');
  if (term.length < 2) return null;
  const phoneLike = /^[+()\-\s0-9]+$/.test(latin.trim());
  const digits = phoneLike ? latin.replace(/\D/g, '').replace(/^0+/, '') : '';
  return {
    term,
    phone: digits.length >= 3 ? digits : '',
    tracking: normalizeTrackingNumber(latin),
    trackingPattern: trackingSearchPattern(latin, true),
  };
}

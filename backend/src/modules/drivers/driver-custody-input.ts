import { isTrackingNumber } from '../../common/tracking-number.js';
import { latinDigits } from './driver-search.js';

/** Spaces and every dash form are ignored when a driver types or a scanner reads a number. */
const SEPARATORS = /[\s\-‐-―]/g;
/** Legacy references (OD-27, OD-168): `FL-` plus letters and digits, folded without separators. */
const LEGACY = /^FL[A-Z0-9]{1,40}$/;

export type CustodyTrackingInput =
  | { kind: 'NUMBER'; value: string }
  | { kind: 'LEGACY'; value: string };

/**
 * OD-230: what a tracking number typed or scanned for a custody confirmation
 * may be. Arabic-Indic and Persian digits become Latin; spaces and dashes are
 * ignored; case is ignored. A number of digits only must be a valid OD-27
 * number (10 digits, first 1–9, Luhn check digit, the project's own helper).
 * Anything else must be a legacy `FL-` reference. Otherwise null.
 */
export function custodyTrackingInput(raw: string): CustodyTrackingInput | null {
  const compact = latinDigits(raw).replace(SEPARATORS, '').toUpperCase();
  if (/^[0-9]+$/.test(compact))
    return isTrackingNumber(compact) ? { kind: 'NUMBER', value: compact } : null;
  return LEGACY.test(compact) ? { kind: 'LEGACY', value: compact } : null;
}

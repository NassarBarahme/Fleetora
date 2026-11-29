import { randomInt } from 'node:crypto';

export function normalizeTrackingNumber(value: string): string {
  const latin = value.trim().replace(/[\u0660-\u0669\u06f0-\u06f9]/g, digit => String(digit.charCodeAt(0) - (digit <= '\u0669' ? 0x660 : 0x6f0)));
  return /^[0-9\s]+$/.test(latin) ? latin.replace(/\s/g, '') : latin;
}
function luhnSum(value: string): number {
  return [...value].reverse().reduce((sum, digit, index) => {
    const n = Number(digit) * (index % 2 ? 2 : 1);
    return sum + (n > 9 ? n - 9 : n);
  }, 0);
}
export function isTrackingNumber(value: string): boolean {
  const raw = normalizeTrackingNumber(value);
  return /^[1-9][0-9]{9}$/.test(raw) && luhnSum(raw) % 10 === 0;
}
export function generateTrackingNumber(random: () => number = () => randomInt(100_000_000, 1_000_000_000)): string {
  const prefix = String(random());
  if (!/^[1-9][0-9]{8}$/.test(prefix)) throw new Error('Invalid tracking entropy');
  return prefix + String((10 - luhnSum(prefix + '0') % 10) % 10);
}
export function trackingSearchPattern(search: string, staff = false): string {
  const raw = normalizeTrackingNumber(search).replace(/[\\%_]/g, '\\$&');
  return `%${raw}${staff && /^[0-9]{4}$/.test(raw) ? '' : '%'}`;
}
function trackingCollision(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = 'sqlState' in error ? error.sqlState : 'code' in error ? error.code : undefined;
  if (code === '23505' || code === 'P2002') {
    const text = ['constraint', 'constraintName', 'message', 'originalMessage'].flatMap(key => key in error ? [String(Reflect.get(error, key))] : []).join(' ');
    if (/\bshipments_trackingNumber_(key|unique)\b/i.test(text)) return true;
    if ('meta' in error && error.meta && typeof error.meta === 'object' && 'target' in error.meta && Array.isArray(error.meta.target) && error.meta.target.length === 1 && error.meta.target[0] === 'trackingNumber') return true;
  }
  return 'cause' in error && trackingCollision(error.cause);
}
/** Retry outside the failed PostgreSQL transaction, before stores map diagnostics. */
export async function withTrackingNumberRetry<T>(transaction: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await transaction(); }
    catch (error) { if (attempt >= 9 || !trackingCollision(error)) throw error; }
  }
}

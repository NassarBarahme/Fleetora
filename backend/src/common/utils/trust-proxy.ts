import { isIP } from 'node:net';

/** Express named ranges accepted by `trust proxy`. */
const NAMED_RANGES = new Set(['loopback', 'linklocal', 'uniquelocal']);
const MAX_HOPS = 5;

export type TrustProxySetting = false | number | string[];

function validEntry(entry: string): boolean {
  if (NAMED_RANGES.has(entry)) return true;
  const [address, prefix, extra] = entry.split('/');
  if (extra !== undefined) return false;
  const family = isIP(address);
  if (!family) return false;
  if (prefix === undefined) return true;
  if (!/^\d{1,3}$/.test(prefix)) return false;
  return Number(prefix) <= (family === 4 ? 32 : 128);
}

/**
 * TRUST_PROXY is off unless explicitly configured. Without it Express keeps the
 * TCP peer as `request.ip` and forwarding headers are ignored. When the backend
 * sits behind a reverse proxy, configure the hop count (1..5) or the proxies'
 * addresses/CIDR ranges so each mobile client is rate limited by its own address.
 * Trusting every hop ("true") would let any client spoof its address, so it is refused.
 */
export function resolveTrustProxy(value: string | undefined): TrustProxySetting {
  const text = value?.trim() ?? '';
  if (text === '' || ['false', '0', 'off'].includes(text.toLowerCase())) return false;
  if (/^\d+$/.test(text)) {
    const hops = Number(text);
    if (hops >= 1 && hops <= MAX_HOPS) return hops;
    throw new Error('Invalid TRUST_PROXY');
  }
  const entries = text.split(',').map((entry) => entry.trim());
  if (entries.some((entry) => !validEntry(entry))) throw new Error('Invalid TRUST_PROXY');
  return entries;
}

export function applyTrustProxy(app: { set(setting: string, value: unknown): unknown }, value: string | undefined): void {
  const setting = resolveTrustProxy(value);
  if (setting !== false) app.set('trust proxy', setting);
}

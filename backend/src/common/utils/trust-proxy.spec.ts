import { describe, expect, it, vi } from 'vitest';
import { applyTrustProxy, resolveTrustProxy } from './trust-proxy.js';

describe('TRUST_PROXY resolution (off by default)', () => {
  it('stays off when unset, empty or explicitly disabled', () => {
    for (const value of [undefined, '', '  ', 'false', 'FALSE', '0', 'off'])
      expect(resolveTrustProxy(value)).toBe(false);
  });

  it('accepts a bounded hop count', () => {
    expect(resolveTrustProxy('1')).toBe(1);
    expect(resolveTrustProxy(' 2 ')).toBe(2);
    expect(resolveTrustProxy('5')).toBe(5);
  });

  it('accepts explicit proxy addresses, CIDR ranges and Express named ranges', () => {
    expect(resolveTrustProxy('10.0.0.1, 10.0.0.0/8,loopback')).toEqual(['10.0.0.1', '10.0.0.0/8', 'loopback']);
    expect(resolveTrustProxy('fd00::/8,uniquelocal,linklocal')).toEqual(['fd00::/8', 'uniquelocal', 'linklocal']);
  });

  it('refuses trust-everything and malformed values instead of silently trusting spoofable headers', () => {
    for (const value of ['true', 'TRUE', '*', '6', '-1', '1.5', '10.0.0.0/33', 'fd00::/129', 'example.com', '10.0.0.1,', '10.0.0.256'])
      expect(() => resolveTrustProxy(value), value).toThrow('Invalid TRUST_PROXY');
  });

  it('configures Express only when enabled', () => {
    const app = { set: vi.fn() };
    applyTrustProxy(app, undefined);
    expect(app.set).not.toHaveBeenCalled();
    applyTrustProxy(app, '1');
    expect(app.set).toHaveBeenCalledWith('trust proxy', 1);
  });
});

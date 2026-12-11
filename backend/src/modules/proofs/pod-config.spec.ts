import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { readPodConfig } from './pod-config.js';

const key = randomBytes(32);
const env = (values: Record<string, string | undefined>) => (name: string) => values[name];

describe('OD-235 readPodConfig', () => {
  it('is off by default and never needs a key', () => {
    const config = readPodConfig(env({}));
    expect(config).toMatchObject({ enabled: false, retentionDays: 180, warning: null });
    expect(config.key).toBeNull();
  });

  it('is on with the flag exactly "true" and a 32-byte key in base64 or hex', () => {
    for (const value of [key.toString('base64'), key.toString('hex')]) {
      const config = readPodConfig(env({ DRIVER_POD_ENABLED: 'true', POD_ENCRYPTION_KEY: value }));
      expect(config.enabled).toBe(true);
      expect(config.key?.equals(key)).toBe(true);
    }
    expect(readPodConfig(env({ DRIVER_POD_ENABLED: 'TRUE', POD_ENCRYPTION_KEY: key.toString('hex') })).enabled).toBe(false);
  });

  it('flag on without a key: stays off with a warning that names the variable only', () => {
    const config = readPodConfig(env({ DRIVER_POD_ENABLED: 'true', POD_ENCRYPTION_KEY: '' }));
    expect(config.enabled).toBe(false);
    expect(config.warning).toContain('POD_ENCRYPTION_KEY');
  });

  it('flag on with a malformed key stops startup, without echoing the value', () => {
    for (const bad of ['short', randomBytes(16).toString('base64'), 'z'.repeat(64)]) {
      let message = '';
      try { readPodConfig(env({ DRIVER_POD_ENABLED: 'true', POD_ENCRYPTION_KEY: bad })); } catch (error) { message = (error as Error).message; }
      expect(message, bad).toContain('POD_ENCRYPTION_KEY');
      expect(message, bad).not.toContain(bad);
    }
    // Flag off: the key is not even read.
    expect(readPodConfig(env({ POD_ENCRYPTION_KEY: 'short' })).enabled).toBe(false);
  });

  it('retention days: 1..3650, default 180; anything else stops startup', () => {
    expect(readPodConfig(env({ DRIVER_POD_RETENTION_DAYS: '30' })).retentionDays).toBe(30);
    for (const bad of ['0', '-1', '3651', '1.5', 'x'])
      expect(() => readPodConfig(env({ DRIVER_POD_RETENTION_DAYS: bad })), bad).toThrow(/DRIVER_POD_RETENTION_DAYS/);
  });
});

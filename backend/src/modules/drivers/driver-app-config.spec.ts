import { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';
import {
  compareSemver,
  DriverAppConfigService,
  readDriverAppVersions,
} from './driver-app-config.js';

const from = (values: Record<string, string>) => (name: string) => values[name];

describe('driver app config (DRIVER_API_V1 v1.1 app-config)', () => {
  it('treats missing and empty variables as no minimum and no latest', () => {
    expect(readDriverAppVersions(from({ DRIVER_APP_MIN_VERSION_IOS: '  ' }))).toEqual({
      android: { minSupportedVersion: null, latestVersion: null },
      ios: { minSupportedVersion: null, latestVersion: null },
    });
  });

  it('returns valid versions per platform', () => {
    expect(
      readDriverAppVersions(
        from({
          DRIVER_APP_MIN_VERSION_ANDROID: '1.2.0',
          DRIVER_APP_LATEST_VERSION_ANDROID: '1.10.0+45',
          DRIVER_APP_LATEST_VERSION_IOS: '2.0.0-beta.1',
        }),
      ),
    ).toEqual({
      android: { minSupportedVersion: '1.2.0', latestVersion: '1.10.0+45' },
      ios: { minSupportedVersion: null, latestVersion: '2.0.0-beta.1' },
    });
  });

  it('fails with the variable name on an invalid version or min above latest', () => {
    for (const bad of ['1.2', 'v1.2.0', '01.2.0', '1.2.0.4', 'latest'])
      expect(() =>
        readDriverAppVersions(from({ DRIVER_APP_MIN_VERSION_ANDROID: bad })),
      ).toThrow(/^DRIVER_APP_MIN_VERSION_ANDROID must be a semantic version/);
    expect(() =>
      readDriverAppVersions(
        from({ DRIVER_APP_MIN_VERSION_IOS: '1.10.0', DRIVER_APP_LATEST_VERSION_IOS: '1.9.0' }),
      ),
    ).toThrow('DRIVER_APP_MIN_VERSION_IOS must not be higher than DRIVER_APP_LATEST_VERSION_IOS');
  });

  it('compares semantic versions numerically and ignores build metadata', () => {
    expect(compareSemver('1.10.0', '1.9.0')).toBe(1);
    expect(compareSemver('1.9.0', '1.10.0')).toBe(-1);
    expect(compareSemver('1.2.0+7', '1.2.0+8')).toBe(0);
    expect(compareSemver('1.2.0-rc.1', '1.2.0')).toBe(-1);
    expect(compareSemver('1.2.0-rc.2', '1.2.0-rc.10')).toBe(-1);
  });

  it('fails construction (startup) on an invalid value and reads the COD flag per request', () => {
    expect(
      () => new DriverAppConfigService(new ConfigService({ DRIVER_APP_LATEST_VERSION_IOS: 'x' })),
    ).toThrow(/DRIVER_APP_LATEST_VERSION_IOS/);
    const values: Record<string, string> = { DRIVER_COD_DELIVERY_ENABLED: 'false' };
    const service = new DriverAppConfigService({
      get: (name: string) => values[name],
    } as unknown as ConfigService);
    expect(service.current().flags.codDeliveryEnabled).toBe(false);
    values.DRIVER_COD_DELIVERY_ENABLED = 'true';
    expect(service.current().flags.codDeliveryEnabled).toBe(true);
    values.DRIVER_COD_DELIVERY_ENABLED = 'TRUE';
    expect(service.current().flags.codDeliveryEnabled).toBe(false);
  });
});

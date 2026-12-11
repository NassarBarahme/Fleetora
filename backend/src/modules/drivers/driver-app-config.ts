import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** OD-147 flag, read per request like DriverParcelService does. */
const COD_FLAG = 'DRIVER_COD_DELIVERY_ENABLED';

/** Semantic Versioning 2.0.0 (semver.org), without a leading "v". */
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

export const DRIVER_APP_PLATFORMS = ['android', 'ios'] as const;
export type DriverAppPlatform = (typeof DRIVER_APP_PLATFORMS)[number];

const ENV = {
  android: {
    min: 'DRIVER_APP_MIN_VERSION_ANDROID',
    latest: 'DRIVER_APP_LATEST_VERSION_ANDROID',
  },
  ios: {
    min: 'DRIVER_APP_MIN_VERSION_IOS',
    latest: 'DRIVER_APP_LATEST_VERSION_IOS',
  },
} as const;

export type DriverAppVersions = {
  minSupportedVersion: string | null;
  latestVersion: string | null;
};

/** Numeric precedence of MAJOR.MINOR.PATCH; pre-release sorts before release, build ignored. */
export function compareSemver(a: string, b: string): number {
  const parse = (value: string) => {
    const match = SEMVER.exec(value);
    if (!match) throw new Error('Not a semantic version');
    return {
      core: [match[1], match[2], match[3]].map(Number),
      pre: match[4] ?? null,
    };
  };
  const x = parse(a),
    y = parse(b);
  for (let i = 0; i < 3; i++)
    if (x.core[i] !== y.core[i]) return x.core[i]! < y.core[i]! ? -1 : 1;
  if (x.pre === y.pre) return 0;
  if (x.pre === null) return 1;
  if (y.pre === null) return -1;
  const left = x.pre.split('.'),
    right = y.pre.split('.');
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const l = left[i],
      r = right[i];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    if (l === r) continue;
    const ln = /^\d+$/.test(l),
      rn = /^\d+$/.test(r);
    if (ln && rn) return Number(l) < Number(r) ? -1 : 1;
    if (ln) return -1;
    if (rn) return 1;
    return l < r ? -1 : 1;
  }
  return 0;
}

/**
 * Reads and validates the driver app version variables. Empty or missing
 * means "no minimum" / "unknown latest". A value that is not a semantic
 * version, or a minimum above the latest, stops startup with the variable's
 * name (never its neighbours' values or any secret).
 */
export function readDriverAppVersions(
  read: (name: string) => string | undefined,
): Record<DriverAppPlatform, DriverAppVersions> {
  const value = (name: string) => {
    const raw = read(name)?.trim() ?? '';
    if (!raw) return null;
    if (!SEMVER.test(raw))
      throw new Error(
        `${name} must be a semantic version such as 1.4.0 (or empty for none)`,
      );
    return raw;
  };
  const platform = (key: DriverAppPlatform): DriverAppVersions => {
    const min = value(ENV[key].min),
      latest = value(ENV[key].latest);
    if (min && latest && compareSemver(min, latest) > 0)
      throw new Error(
        `${ENV[key].min} must not be higher than ${ENV[key].latest}`,
      );
    return { minSupportedVersion: min, latestVersion: latest };
  };
  return { android: platform('android'), ios: platform('ios') };
}

/**
 * DRIVER_API_V1 v1.1 `GET /driver/app-config`. Versions are validated once
 * when the module starts (an invalid value fails startup); the COD flag is
 * read per request so it always reflects the server's real state (OD-147).
 * Enforcement stays in the app and is soft: no endpoint refuses old apps.
 */
@Injectable()
export class DriverAppConfigService {
  private readonly versions: Record<DriverAppPlatform, DriverAppVersions>;

  constructor(@Inject(ConfigService) private readonly config: ConfigService) {
    this.versions = readDriverAppVersions((name) =>
      this.config.get<string>(name),
    );
  }

  /** `requireCustodyBeforeStart` is the caller's company switch (OD-232), additive in `flags`. */
  current(requireCustodyBeforeStart = false, proofOfDeliveryPolicy?: string) {
    return {
      android: { ...this.versions.android },
      ios: { ...this.versions.ios },
      flags: {
        codDeliveryEnabled: this.config.get<string>(COD_FLAG) === 'true',
        requireCustodyBeforeStart,
        // OD-235: the company default, only while the feature is on.
        ...(proofOfDeliveryPolicy ? { proofOfDeliveryPolicy } : {}),
      },
    };
  }
}

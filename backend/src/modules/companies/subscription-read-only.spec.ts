import { Temporal } from 'temporal-polyfill';
import { describe, expect, it } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  COMPANY_OPERATIONS,
  MERCHANT_READ_ONLY_MESSAGE,
  READ_ONLY_POLICY,
  SUBSCRIPTION_READ_ONLY,
  SubscriptionReadOnlyException,
  type CompanyOperation,
  enforceSubscriptionPhase,
  readOnlyAllows,
} from './company-access.gate.js';
import {
  GRACE_DAYS_DEFAULT,
  GRACE_DAYS_MAX,
  subscriptionStatus,
  subscriptionStatusAt,
} from '../platform-plans/subscription-phase.js';

/**
 * OD-97: the READ_ONLY classification of every gate operation. This is the
 * table approved with OD-97 and copied into TRACEABILITY.md; changing a row
 * here is a product decision, not a refactor.
 */
const EXPECTED: Record<CompanyOperation, 'allow' | 'deny'> = {
  // Creations (OD-17: no new parcels, merchants, drivers, staff, invitations).
  'parcel.create': 'deny',
  'merchant.create': 'deny',
  'driver.create': 'deny',
  'staff.invite': 'deny',
  'staff.accept': 'deny',
  'driver.activate': 'deny',
  // In-flight parcels, COD, custody and settlements (OD-17).
  inflight: 'allow',
  'parcel.edit': 'allow',
  'parcel.cancel': 'allow',
  'parcel.request': 'allow',
  pickup: 'allow',
  'finance.correction': 'allow',
  'driver.location': 'allow',
  'driver.suspension': 'allow',
  'vehicle.assign': 'allow',
  'pricing.expire': 'allow',
  // Access reductions and per-user preferences.
  'access.revoke': 'allow',
  'company.admin.accept': 'allow',
  'onboarding.dismiss': 'allow',
  // Invitations, acceptance and configuration / master data.
  'driver.invite': 'deny',
  'merchant.invite': 'deny',
  'merchant.accept': 'deny',
  'merchant.employee.edit': 'deny',
  'parcel.import.preview': 'deny',
  'pricing.respond': 'deny',
  'pricing.configure': 'deny',
  'merchant.edit': 'deny',
  'driver.edit': 'deny',
  'staff.role': 'deny',
  'staff.reactivate': 'deny',
  'vehicle.edit': 'deny',
  'warehouse.edit': 'deny',
  'company.profile': 'deny',
  'company.headquarters': 'deny',
  'write.other': 'deny',
  // Reads and sessions.
  read: 'allow',
  request: 'allow',
  session: 'allow',
  'driver.session': 'allow',
  'sign-in': 'allow',
};

describe('OD-97 READ_ONLY operation map', () => {
  it('classifies every gate operation exactly once, with nothing left over', () => {
    const unclassified = COMPANY_OPERATIONS.filter((op) => !Object.hasOwn(READ_ONLY_POLICY, op));
    expect(unclassified).toEqual([]);
    expect(Object.keys(READ_ONLY_POLICY).sort()).toEqual([...COMPANY_OPERATIONS].sort());
  });

  it('matches the approved table', () => {
    expect({ ...READ_ONLY_POLICY }).toEqual(EXPECTED);
  });

  it.each(COMPANY_OPERATIONS)('%s follows its classification', (op) => {
    expect(readOnlyAllows(op)).toBe(EXPECTED[op] === 'allow');
  });

  it('denies an operation without a classification', () => {
    expect(readOnlyAllows('pricing.unknown')).toBe(false);
    expect(readOnlyAllows('')).toBe(false);
    expect(readOnlyAllows('__proto__')).toBe(false);
    expect(readOnlyAllows('toString')).toBe(false);
  });
});

describe('OD-95 subscription phase (Asia/Hebron calendar days)', () => {
  it('has a 7-day default and a 0..90 range', () => {
    expect(GRACE_DAYS_DEFAULT).toBe(7);
    expect(GRACE_DAYS_MAX).toBe(90);
  });

  it('no end date (Legacy) is always ACTIVE', () => {
    expect(subscriptionStatus(null, 7, '2099-01-01')).toEqual({
      phase: 'ACTIVE', endsOn: null, graceEndsOn: null, readOnlySince: null,
    });
  });

  it.each([
    ['2026-12-01', 'ACTIVE'],
    ['2026-12-10', 'ACTIVE'], // the end date is the last active day
    ['2026-12-11', 'GRACE'],
    ['2026-12-17', 'GRACE'], // the last grace day
    ['2026-12-18', 'READ_ONLY'],
    ['2027-03-01', 'READ_ONLY'],
  ] as const)('ends 2026-12-10, 7 grace days: %s is %s', (today, phase) => {
    expect(subscriptionStatus('2026-12-10', 7, today)).toEqual({
      phase, endsOn: '2026-12-10', graceEndsOn: '2026-12-17', readOnlySince: '2026-12-18',
    });
  });

  it('a grace of 0 days goes from ACTIVE straight to READ_ONLY', () => {
    expect(subscriptionStatus('2026-12-10', 0, '2026-12-10').phase).toBe('ACTIVE');
    expect(subscriptionStatus('2026-12-10', 0, '2026-12-11')).toEqual({
      phase: 'READ_ONLY', endsOn: '2026-12-10', graceEndsOn: '2026-12-10', readOnlySince: '2026-12-11',
    });
  });

  it('a grace length change moves the boundary', () => {
    expect(subscriptionStatus('2026-12-10', 7, '2026-12-20').phase).toBe('READ_ONLY');
    expect(subscriptionStatus('2026-12-10', 14, '2026-12-20').phase).toBe('GRACE');
    expect(subscriptionStatus('2026-12-10', 3, '2026-12-14').phase).toBe('READ_ONLY');
  });

  it('crosses month and year ends by calendar days', () => {
    expect(subscriptionStatus('2026-12-28', 7, '2027-01-04').phase).toBe('GRACE');
    expect(subscriptionStatus('2026-12-28', 7, '2027-01-05').phase).toBe('READ_ONLY');
  });

  const at = (iso: string) => Temporal.Instant.from(iso);
  it('switches at Asia/Hebron midnight in winter (UTC+2), not at UTC midnight', () => {
    // 2026-12-10 is the end date; Hebron midnight into 2026-12-11 is 22:00Z.
    expect(subscriptionStatusAt('2026-12-10', 7, at('2026-12-10T21:59:59Z')).phase).toBe('ACTIVE');
    expect(subscriptionStatusAt('2026-12-10', 7, at('2026-12-10T22:00:00Z')).phase).toBe('GRACE');
    // Last grace day 2026-12-17; read-only from Hebron midnight (2026-12-17T22:00Z).
    expect(subscriptionStatusAt('2026-12-10', 7, at('2026-12-17T21:59:59Z')).phase).toBe('GRACE');
    expect(subscriptionStatusAt('2026-12-10', 7, at('2026-12-17T22:00:00Z')).phase).toBe('READ_ONLY');
  });

  it('switches at Asia/Hebron midnight in summer (UTC+3)', () => {
    expect(subscriptionStatusAt('2027-06-10', 7, at('2027-06-10T20:59:59Z')).phase).toBe('ACTIVE');
    expect(subscriptionStatusAt('2027-06-10', 7, at('2027-06-10T21:00:00Z')).phase).toBe('GRACE');
    expect(subscriptionStatusAt('2027-06-10', 7, at('2027-06-17T21:00:00Z')).phase).toBe('READ_ONLY');
  });
});

type Rows = { assignment?: { endsOn: string | null } | null; settings?: { graceDays: number } | null };
function fakeTx(rows: Rows) {
  const reads: string[] = [];
  const model = (name: string, row: unknown) => {
    const q = {
      where: () => q,
      select: () => q,
      orderBy: () => q,
      limit: () => q,
      first: async () => {
        reads.push(name);
        return row ?? null;
      },
    };
    return q;
  };
  const tx = {
    orm: {
      public: {
        CompanyPlanAssignment: model('CompanyPlanAssignment', rows.assignment),
        PlatformSetting: model('PlatformSetting', rows.settings),
      },
    },
  };
  return { tx: tx as unknown as Parameters<typeof enforceSubscriptionPhase>[1], reads };
}
const prisma = {} as PrismaService;
const LONG_AGO = '2020-01-01';

describe('OD-98 READ_ONLY refusal', () => {
  it('refuses a denied operation with 409, a stable code and company details', async () => {
    const { tx } = fakeTx({ assignment: { endsOn: LONG_AGO }, settings: { graceDays: 7 } });
    const error = await enforceSubscriptionPhase(prisma, tx, 'company-a', 'parcel.create', 'company').then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(SubscriptionReadOnlyException);
    const exception = error as SubscriptionReadOnlyException;
    expect(exception.getStatus()).toBe(409);
    expect(exception.getResponse()).toEqual({
      code: SUBSCRIPTION_READ_ONLY,
      message: expect.stringContaining('read-only'),
      details: { endedOn: LONG_AGO, readOnlySince: '2020-01-09' },
    });
  });

  it('merchant users get the generic message without plan details (OD-91)', async () => {
    const { tx } = fakeTx({ assignment: { endsOn: LONG_AGO }, settings: { graceDays: 7 } });
    const error = await enforceSubscriptionPhase(prisma, tx, 'company-a', 'pricing.respond', 'merchant').then(
      () => null,
      (e: unknown) => e,
    );
    const exception = error as SubscriptionReadOnlyException;
    expect(exception.getStatus()).toBe(409);
    expect(exception.getResponse()).toEqual({ code: SUBSCRIPTION_READ_ONLY, message: MERCHANT_READ_ONLY_MESSAGE });
    expect(JSON.stringify(exception.getResponse())).not.toMatch(/2020|endedOn|readOnlySince|plan/i);
  });

  it('allows an in-flight operation without reading the subscription', async () => {
    const { tx, reads } = fakeTx({ assignment: { endsOn: LONG_AGO }, settings: { graceDays: 7 } });
    await expect(enforceSubscriptionPhase(prisma, tx, 'company-a', 'inflight', 'company')).resolves.toBeUndefined();
    expect(reads).toEqual([]);
  });

  it('allows denied operations while ACTIVE, during GRACE and with no end date', async () => {
    const yesterday = Temporal.Now.plainDateISO('Asia/Hebron').subtract({ days: 1 }).toString();
    for (const rows of [
      { assignment: { endsOn: null }, settings: { graceDays: 0 } },
      { assignment: null, settings: null },
      { assignment: { endsOn: yesterday }, settings: { graceDays: 7 } },
      { assignment: { endsOn: '2999-01-01' }, settings: { graceDays: 0 } },
    ]) {
      const { tx } = fakeTx(rows);
      await expect(enforceSubscriptionPhase(prisma, tx, 'company-a', 'parcel.create', 'company')).resolves.toBeUndefined();
    }
  });

  it('uses the 7-day default when the settings row is missing', async () => {
    const eightDaysAgo = Temporal.Now.plainDateISO('Asia/Hebron').subtract({ days: 8 }).toString();
    const sevenDaysAgo = Temporal.Now.plainDateISO('Asia/Hebron').subtract({ days: 7 }).toString();
    await expect(
      enforceSubscriptionPhase(prisma, fakeTx({ assignment: { endsOn: sevenDaysAgo } }).tx, 'c', 'driver.create', 'company'),
    ).resolves.toBeUndefined();
    await expect(
      enforceSubscriptionPhase(prisma, fakeTx({ assignment: { endsOn: eightDaysAgo } }).tx, 'c', 'driver.create', 'company'),
    ).rejects.toBeInstanceOf(SubscriptionReadOnlyException);
  });

  it('never looks like an authentication failure', () => {
    const exception = new SubscriptionReadOnlyException({ endedOn: LONG_AGO, readOnlySince: '2020-01-09' }, 'company');
    expect(exception.getStatus()).not.toBe(401);
    expect(exception.getStatus()).not.toBe(403);
  });
});

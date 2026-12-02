import 'reflect-metadata';
import { ConflictException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import {
  CreatePlatformPlanDto,
  PlatformPlanListDto,
  PlatformPlanRevisionDto,
  PlatformPlanVersionDto,
} from './platform-plans.dto.js';
import {
  LEGACY_PLAN_KEY,
  assertPlanWritable,
  matchesPlanSearch,
  planFields,
} from './platform-plan-policy.js';

const valid = {
  nameAr: 'الباقة الأساسية',
  nameEn: 'Basic',
  descriptionAr: 'وصف',
  descriptionEn: 'Description',
  maxDrivers: 5,
  maxStaffUsers: 0,
  maxMerchants: null,
  maxParcelsPerMonth: 1000,
};
async function errors(type: new () => object, input: unknown) {
  return (await validate(plainToInstance(type, input), {
    whitelist: true,
    forbidNonWhitelisted: true,
  })).map((error) => error.property);
}

describe('OD-60 platform plan fields', () => {
  it('accepts AR/EN names, optional descriptions and empty (unlimited) or whole-number limits', async () => {
    expect(await errors(CreatePlatformPlanDto, valid)).toEqual([]);
    expect(
      await errors(CreatePlatformPlanDto, { nameAr: 'أ', nameEn: 'A' }),
    ).toEqual([]);
  });
  it.each([
    ['nameAr', undefined],
    ['nameAr', '   '],
    ['nameEn', ''],
    ['nameEn', 'x'.repeat(121)],
    ['descriptionAr', 'x'.repeat(501)],
    ['maxDrivers', -1],
    ['maxStaffUsers', 1.5],
    ['maxMerchants', '3'],
    ['maxParcelsPerMonth', 1_000_000_001],
  ])('rejects %s = %j', async (field, value) => {
    expect(
      await errors(CreatePlatformPlanDto, { ...valid, [field]: value }),
    ).toContain(field);
  });
  it.each(['status', 'systemKey', 'legacy', 'version', 'companyId'])(
    'does not accept the protected field %s',
    async (field) => {
      expect(
        await errors(CreatePlatformPlanDto, { ...valid, [field]: 'LEGACY' }),
      ).toContain(field);
    },
  );
  it('requires a positive expected revision for versions and archive', async () => {
    expect(await errors(PlatformPlanVersionDto, valid)).toContain('revision');
    expect(
      await errors(PlatformPlanVersionDto, { ...valid, revision: 2 }),
    ).toEqual([]);
    expect(await errors(PlatformPlanRevisionDto, { revision: 0 })).toContain(
      'revision',
    );
    expect(await errors(PlatformPlanRevisionDto, { revision: 1 })).toEqual([]);
  });
  it('filters the list by ACTIVE (default), ARCHIVED or ALL only', async () => {
    expect(plainToInstance(PlatformPlanListDto, {}).status).toBe('ACTIVE');
    for (const status of ['ACTIVE', 'ARCHIVED', 'ALL'])
      expect(await errors(PlatformPlanListDto, { status })).toEqual([]);
    expect(await errors(PlatformPlanListDto, { status: 'LEGACY' })).toContain(
      'status',
    );
  });
  it('normalizes names and descriptions, and stores empty limits as unlimited (null)', () => {
    expect(
      planFields({
        nameAr: '  باقة  ',
        nameEn: ' Plan ',
        descriptionAr: '   ',
        maxDrivers: 0,
      }),
    ).toEqual({
      nameAr: 'باقة',
      nameEn: 'Plan',
      descriptionAr: null,
      descriptionEn: null,
      maxDrivers: 0,
      maxStaffUsers: null,
      maxMerchants: null,
      maxParcelsPerMonth: null,
    });
  });
});

describe('OD-58/OD-60 plan write rules', () => {
  const plan = { systemKey: null, status: 'ACTIVE', revision: 3 };
  it('allows a write on the current revision of an active plan', () => {
    expect(() => assertPlanWritable(plan, 3)).not.toThrow();
  });
  it('rejects a stale revision', () => {
    expect(() => assertPlanWritable(plan, 2)).toThrow(ConflictException);
  });
  it('locks Legacy and archived plans even on the current revision', () => {
    expect(() =>
      assertPlanWritable({ ...plan, systemKey: LEGACY_PLAN_KEY }, 3),
    ).toThrow('Legacy plan is locked');
    expect(() =>
      assertPlanWritable({ ...plan, status: 'ARCHIVED' }, 3),
    ).toThrow('Archived plans are read-only');
  });
});

describe('UX-01 server-side plan search for the plan picker', () => {
  const plan = { nameAr: 'الباقة الأساسيّة', nameEn: 'Basic Plus' };
  it('matches either name with Arabic folding and case-insensitive English', () => {
    expect(matchesPlanSearch(plan, '')).toBe(true);
    expect(matchesPlanSearch(plan, 'basic')).toBe(true);
    expect(matchesPlanSearch(plan, 'PLUS')).toBe(true);
    expect(matchesPlanSearch(plan, 'الاساسية')).toBe(true);
    expect(matchesPlanSearch(plan, 'أساسيه')).toBe(true);
    expect(matchesPlanSearch(plan, 'pro')).toBe(false);
  });
  it('accepts an optional bounded search on the list query', async () => {
    expect(await errors(PlatformPlanListDto, { status: 'ACTIVE', search: 'باقة' })).toEqual([]);
    expect(await errors(PlatformPlanListDto, { search: 'x'.repeat(101) })).toEqual(['search']);
  });
});

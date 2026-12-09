import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CompanyPageDto } from './companies.dto.js';

const errors = async (input: unknown) =>
  (await validate(plainToInstance(CompanyPageDto, input), { whitelist: true, forbidNonWhitelisted: true })).map((e) => e.property);

describe('OD-75 platform companies list query', () => {
  it('accepts status, search, paging and an optional plan id filter', async () => {
    expect(await errors({ page: '2', pageSize: '25', status: 'SUSPENDED', search: 'قدس', planId: '20000000-0000-4000-8000-000000000001' })).toEqual([]);
    expect(await errors({})).toEqual([]);
  });
  it('rejects a malformed plan id or unknown status', async () => {
    expect((await errors({ planId: 'basic', status: 'GRACE' })).sort()).toEqual(['planId', 'status']);
  });
});

describe('platform companies list subscription filters and sorting', () => {
  it('accepts a phase, an expiry window of 7, 30 or 60 days, near-limit and a sort', async () => {
    expect(await errors({ phase: 'GRACE', expiresWithinDays: '30', nearLimit: 'true', sort: 'expiresAt', direction: 'desc' })).toEqual([]);
    expect(await errors({ phase: 'READ_ONLY' })).toEqual([]);
    expect(await errors({ phase: 'ACTIVE', expiresWithinDays: '7', sort: 'name', direction: 'asc' })).toEqual([]);
    expect(await errors({ nearLimit: 'false', sort: 'createdAt' })).toEqual([]);
  });
  it('rejects an unknown phase, window, sort or direction', async () => {
    expect((await errors({ phase: 'EXPIRED', expiresWithinDays: '14', sort: 'plan', direction: 'up' })).sort()).toEqual(['direction', 'expiresWithinDays', 'phase', 'sort']);
  });
  it('rejects a non-boolean near-limit flag', async () => {
    expect(await errors({ nearLimit: 'maybe' })).toEqual(['nearLimit']);
  });
  it('parses the near-limit flag and window into typed values', () => {
    const dto = plainToInstance(CompanyPageDto, { nearLimit: 'true', expiresWithinDays: '60' });
    expect(dto.nearLimit).toBe(true);
    expect(dto.expiresWithinDays).toBe(60);
    expect(plainToInstance(CompanyPageDto, { nearLimit: 'false' }).nearLimit).toBe(false);
  });
});

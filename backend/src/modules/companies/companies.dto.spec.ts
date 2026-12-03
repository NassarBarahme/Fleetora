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

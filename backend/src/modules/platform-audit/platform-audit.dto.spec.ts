import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { AuditActorsDto, AuditExportDto, AuditPageDto, strictAuditQuery } from './platform-audit.dto.js';

const errors = async <T extends object>(dto: new () => T, input: unknown) =>
  (await validate(plainToInstance(dto, input), { whitelist: true, forbidNonWhitelisted: true })).map((e) => e.property).sort();
const id = '20000000-0000-4000-8000-000000000001';

describe('BR-053/OD-80 platform audit query', () => {
  it('accepts paging, every filter and an Asia/Hebron day range', async () => {
    expect(await errors(AuditPageDto, { page: '2', pageSize: '25', actorId: id, companyId: id, type: 'PAYMENTS', from: '2026-12-01', to: '2026-12-31', search: 'قدس' })).toEqual([]);
    expect(await errors(AuditPageDto, { from: '2026-12-01', to: '2026-12-01' })).toEqual([]);
    expect(await errors(AuditPageDto, {})).toEqual([]);
  });
  it('rejects malformed ids, unknown types, impossible or reversed dates, long searches and oversized pages', async () => {
    expect(await errors(AuditPageDto, { actorId: 'owner', companyId: '1', type: 'PROFILE' })).toEqual(['actorId', 'companyId', 'type']);
    expect(await errors(AuditPageDto, { from: '2026-02-30', to: '31/12/2026' })).toEqual(['from', 'to']);
    expect(await errors(AuditPageDto, { from: '2026-12-31', to: '2026-12-01' })).toEqual(['to']);
    expect(await errors(AuditPageDto, { search: 'x'.repeat(101), pageSize: '101', page: '0' })).toEqual(['page', 'pageSize', 'search']);
    expect(await errors(AuditPageDto, { details: '{}' })).toEqual(['details']);
  });
  it('actor picker accepts a search or one id', async () => {
    expect(await errors(AuditActorsDto, { search: 'رنا' })).toEqual([]);
    expect(await errors(AuditActorsDto, { id })).toEqual([]);
    expect(await errors(AuditActorsDto, { id: 'x', search: 'x'.repeat(101) })).toEqual(['id', 'search']);
  });
});

describe('FR-PL-04 platform audit export query', () => {
  it('takes exactly the list filters', async () => {
    expect(await errors(AuditExportDto, { actorId: id, companyId: id, type: 'TEAM', from: '2026-12-01', to: '2026-12-31', search: 'قدس' })).toEqual([]);
    expect(await errors(AuditExportDto, {})).toEqual([]);
  });
  it('has no paging, so a client cannot ask for more than the server cap', async () => {
    expect(await errors(AuditExportDto, { page: '1', pageSize: '100', limit: '999999' })).toEqual(['limit', 'page', 'pageSize']);
  });
  it('rejects the same malformed filters as the list', async () => {
    expect(await errors(AuditExportDto, { actorId: 'x', companyId: '1', type: 'PROFILE', from: '2026-12-31', to: '2026-12-01' })).toEqual(['actorId', 'companyId', 'to', 'type']);
  });
});

describe('FR-PL-04 the audit routes accept only their documented query parameters', () => {
  const run = (metatype: new () => object, value: unknown) =>
    strictAuditQuery().transform(value, { type: 'query', metatype });
  it('rejects a paging parameter on the export and any unknown parameter on the list', async () => {
    await expect(run(AuditExportDto, { pageSize: '5' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(run(AuditExportDto, { page: '2' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(run(AuditPageDto, { details: '{}' })).rejects.toBeInstanceOf(BadRequestException);
  });
  it('still accepts every documented filter and paging on the list', async () => {
    await expect(run(AuditExportDto, { type: 'PAYMENTS', companyId: id, from: '2026-12-01' })).resolves.toMatchObject({ type: 'PAYMENTS' });
    await expect(run(AuditPageDto, { page: '2', pageSize: '10' })).resolves.toMatchObject({ page: 2, pageSize: 10 });
  });
});

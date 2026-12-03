import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import type { App } from 'supertest/types';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TransformInterceptor } from '../../common/interceptors/transform.interceptor.js';
import { AccessTokenStrategy } from '../auth/strategies/access-token.strategy.js';
import { AuthRepository } from '../auth/auth.repository.js';
import { LocalitiesController } from './localities.controller.js';
import { LocalitiesRepository } from './localities.repository.js';
import { LocalitiesService } from './localities.service.js';
import type { LocalityRow } from './locality-search.js';

const rows: LocalityRow[] = [
  { id: 'ramallah', nameEn: 'Ramallah', nameAr: 'رام الله', governorate: 'ramallah', region: 'west-bank', latitude: 31.9038, longitude: 35.2034 },
  { id: 'gaza', nameEn: 'Gaza', nameAr: 'غزة', governorate: 'gaza', region: 'gaza', latitude: 31.5017, longitude: 34.4668 },
];

describe('OD-105 localities HTTP contract (isolated persistence)', () => {
  let app: INestApplication<App>;
  let role = 'COMPANY_ADMIN';
  const jwt = new JwtService({ secret: 'isolated-locality-test-secret' });
  const active = vi.fn(async () => rows);
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [LocalitiesController],
      providers: [
        LocalitiesService,
        AccessTokenStrategy,
        { provide: LocalitiesRepository, useValue: { active } },
        {
          provide: ConfigService,
          useValue: new ConfigService({ ACCESS_TOKEN_SECRET: 'isolated-locality-test-secret' }),
        },
        {
          provide: AuthRepository,
          useValue: {
            findUserById: async () => ({
              id: 'staff', email: null, role, companyId: role === 'PLATFORM_ADMIN' ? null : 'company-a',
              isActive: true, isEmailVerified: true, authVersion: 1,
            }),
            hasDriverIdentity: async () => true,
            findCompanyAccess: async () => ({ approvalStatus: 'ACTIVE', suspended: false, accessVersion: 0 }),
            isCompanyActiveForUser: async () => true,
          },
        },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalInterceptors(new TransformInterceptor());
    await app.init();
  });
  beforeEach(() => {
    role = 'COMPANY_ADMIN';
    active.mockClear();
  });
  afterAll(async () => {
    await app?.close();
  });
  const get = (path: string) =>
    request(app.getHttpServer())
      .get(path)
      .auth(
        jwt.sign({ sub: 'staff', role, orgId: 'company-a', typ: 'access', sessionVersion: 1 }, { expiresIn: '5m' }),
        { type: 'bearer' },
      );

  it.each(['COMPANY_ADMIN', 'OPERATIONS', 'ACCOUNTANT', 'WAREHOUSE'])(
    'serves the reference list privately to authenticated %s',
    async (allowed) => {
      role = allowed;
      const response = await get('/localities?search=%D8%B1%D8%A7%D9%85&selected=gaza').expect(200);
      expect(response.headers['cache-control']).toBe('private, no-store');
      expect(response.body.data.items.map((item: { id: string }) => item.id)).toEqual(['ramallah']);
      expect(response.body.data.selected).toMatchObject({ id: 'gaza', governorateAr: 'غزة' });
    },
  );
  it('returns the nearest town and resolves a stored label', async () => {
    const near = await get('/localities/nearest?latitude=31.904&longitude=35.203').expect(200);
    expect(near.body.data.locality.id).toBe('ramallah');
    expect(near.body.data.distanceKm).toBeLessThan(1);
    const far = await get('/localities/nearest?latitude=48.85&longitude=2.35').expect(200);
    expect(far.body.data).toEqual({ locality: null, distanceKm: null });
    const match = await get(`/localities/match?name=${encodeURIComponent('رام الله')}`).expect(200);
    expect(match.body.data.locality.nameEn).toBe('Ramallah');
  });
  it('rejects anonymous access, drivers and invalid input before reading the list', async () => {
    await request(app.getHttpServer()).get('/localities').expect(401);
    role = 'DRIVER';
    await get('/localities').expect(403);
    role = 'COMPANY_ADMIN';
    for (const path of [
      `/localities?search=${'x'.repeat(101)}`,
      '/localities?selected=Not%20An%20Id',
      '/localities?companyId=company-b',
      '/localities/nearest?latitude=91&longitude=35',
      '/localities/nearest?latitude=31',
      '/localities/nearest?latitude=abc&longitude=35',
      '/localities/match',
      `/localities/match?name=${'x'.repeat(161)}`,
    ])
      await get(path).expect(400);
    expect(active).not.toHaveBeenCalled();
  });
});

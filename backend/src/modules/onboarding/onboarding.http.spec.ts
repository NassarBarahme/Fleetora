import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import postgres from '@prisma/orm-postgres/runtime';
import type { RuntimeQueryable } from '@prisma/orm-postgres/orm-client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Contract } from '../../prisma/generated/contract.d';
import contractJson from '../../prisma/generated/contract.json' with { type: 'json' };
import { TransformInterceptor } from '../../common/interceptors/transform.interceptor.js';
import { AccessTokenStrategy } from '../auth/strategies/access-token.strategy.js';
import { AuthRepository } from '../auth/auth.repository.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { OnboardingController } from './onboarding.controller.js';
import { OnboardingRepository } from './onboarding.repository.js';

describe('OD-47 onboarding HTTP access with isolated persistence', () => {
  let app: INestApplication<App>;
  let role = 'COMPANY_ADMIN';
  const jwt = new JwtService({ secret: 'isolated-onboarding-test-secret' });
  const base = postgres<Contract>({ contractJson });
  const facts = {
    headquartersSet: true, activeZonesWithFee: 0, planZoneTariffs: 1, linkedPricedZones: 1, activatedDrivers: 0,
    invitedMerchants: 2, activeMerchants: 1, parcels: 0, dismissed: false,
  };
  const query = vi.fn(async (_plan: Parameters<RuntimeQueryable['execute']>[0]) => [facts]);

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [OnboardingController],
      providers: [OnboardingRepository, AccessTokenStrategy,
        { provide: PrismaService, useValue: { db: { raw: base.raw, runtime: () => ({ query }) } } },
        { provide: ConfigService, useValue: new ConfigService({ ACCESS_TOKEN_SECRET: 'isolated-onboarding-test-secret' }) },
        { provide: AuthRepository, useValue: {
          findUserById: async () => ({ id: 'admin', email: 'admin@example.invalid', role,
            companyId: 'company-a', isActive: true, isEmailVerified: true }),
          findCompanyAccess: async () => ({ approvalStatus: 'ACTIVE', suspended: false, accessVersion: 0 }),
          isCompanyActiveForUser: async () => true,
        } },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalInterceptors(new TransformInterceptor());
    await app.init();
  });
  beforeEach(() => {
    role = 'COMPANY_ADMIN';
    query.mockClear();
  });
  afterAll(async () => { await app?.close(); });
  const get = () =>
    request(app.getHttpServer()).get('/dashboard/onboarding?companyId=company-b').auth(jwt.sign({
      sub: 'admin', role: 'COMPANY_ADMIN', orgId: 'forged-company', typ: 'access',
    }, { expiresIn: '5m' }), { type: 'bearer' });

  it('returns the derived checklist for the persisted company in one query, never cached', async () => {
    const response = await get().expect(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.body.data).toMatchObject({ companyId: 'company-a', completed: 3, total: 5, visible: true });
    expect(response.body.data.steps.map((step: { done: boolean }) => step.done)).toEqual([true, true, false, true, false]);
    expect(query).toHaveBeenCalledTimes(1);
    const values = query.mock.calls[0][0].ast.collectParamRefs().flatMap((p) => (p.kind === 'param-ref' ? [p.value] : []));
    expect(values).toContain('company-a');
    expect(values).not.toContain('company-b');
    expect(values).not.toContain('forged-company');
  });
  it('requires a bearer token', async () => {
    await request(app.getHttpServer()).get('/dashboard/onboarding').expect(401);
    await request(app.getHttpServer()).post('/dashboard/onboarding/dismiss').expect(401);
    expect(query).not.toHaveBeenCalled();
  });
  it.each(['ACCOUNTANT', 'OPERATIONS', 'WAREHOUSE', 'MERCHANT'])(
    'persisted %s gets 403 despite an admin token and nothing is read',
    async (denied) => {
      role = denied;
      await get().expect(403);
      expect(query).not.toHaveBeenCalled();
    },
  );
});

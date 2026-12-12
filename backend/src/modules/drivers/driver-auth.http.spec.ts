import { BadRequestException, UnauthorizedException, ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DriverAuthController } from './driver-auth.controller.js';
import { DriverAuthService } from './driver-auth.service.js';
import { DriverIdentityService } from './driver-identity.service.js';
import { DriverAccountService } from './driver-account.service.js';
import { DriverStaffIdentityService } from './driver-staff-identity.service.js';
import { AuthService } from '../auth/auth.service.js';
import { ClientSourceService } from '../auth/client-source.js';
import { InMemorySigninRateLimiter } from '../auth/signin-rate-limiter.js';
import { InMemoryRecoveryRateLimiter } from '../auth/recovery-rate-limiter.js';
import { HttpExceptionFilter } from '../../common/exceptions-filter/http-exception.filter.js';
import { TransformInterceptor } from '../../common/interceptors/transform.interceptor.js';
import { applyTrustProxy } from '../../common/utils/trust-proxy.js';
import type { NestExpressApplication } from '@nestjs/platform-express';

const phones = ['0591000001', '0591000002', '0591000003', '0591000004', '0591000005'];

describe('driver auth over HTTP: error codes, Retry-After and client source', () => {
  let app: INestApplication<App> | undefined;
  const driver = {
    signin: vi.fn().mockRejectedValue(new UnauthorizedException({ message: 'Invalid credentials', code: 'INVALID_CREDENTIALS' })),
  };
  const account = {
    confirmReset: vi.fn().mockRejectedValue(new BadRequestException({ message: 'The code is not valid', code: 'RESET_CODE_INVALID' })),
  };

  async function start(trustProxy?: string) {
    const config = new ConfigService({
      ACCESS_TOKEN_SECRET: 'driver-auth-http-access-secret-0123456789',
      SIGNIN_RATE_LIMIT_PAIR_MAX: 2,
      SIGNIN_RATE_LIMIT_ACCOUNT_MAX: 10,
      SIGNIN_RATE_LIMIT_SOURCE_MAX: 3,
    });
    const module = await Test.createTestingModule({
      controllers: [DriverAuthController],
      providers: [
        { provide: DriverAuthService, useValue: driver },
        { provide: DriverIdentityService, useValue: {} },
        { provide: DriverAccountService, useValue: account },
        { provide: DriverStaffIdentityService, useValue: {} },
        { provide: AuthService, useValue: {} },
        { provide: ConfigService, useValue: config },
        ClientSourceService,
        { provide: InMemorySigninRateLimiter, useValue: new InMemorySigninRateLimiter(config) },
        { provide: InMemoryRecoveryRateLimiter, useValue: new InMemoryRecoveryRateLimiter(config) },
      ],
    }).compile();
    const created = module.createNestApplication<NestExpressApplication>({ logger: false });
    applyTrustProxy(created, trustProxy);
    created.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    created.useGlobalInterceptors(new TransformInterceptor());
    created.useGlobalFilters(new HttpExceptionFilter());
    await created.init();
    app = created as unknown as INestApplication<App>;
    return app;
  }
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  const signin = (target: INestApplication<App>, phone: string, forwarded?: string) => {
    const call = request(target.getHttpServer()).post('/driver/auth/signin');
    if (forwarded) call.set('X-Forwarded-For', forwarded);
    return call.send({ phone, password: 'Wrong123' });
  };

  it('returns INVALID_CREDENTIALS, then RATE_LIMITED with retryAfterSeconds and a Retry-After header', async () => {
    const target = await start();
    const failed = await signin(target, phones[0]).expect(401);
    expect(failed.body).toMatchObject({ success: false, message: 'Invalid credentials', code: 'INVALID_CREDENTIALS' });
    await signin(target, phones[0]).expect(401);
    const limited = await signin(target, phones[0]).expect(429);
    expect(limited.body).toMatchObject({ success: false, message: 'Too many sign-in attempts', code: 'RATE_LIMITED' });
    expect(limited.body.retryAfterSeconds).toBeGreaterThan(0);
    expect(limited.headers['retry-after']).toBe(String(limited.body.retryAfterSeconds));
  });

  it('ignores X-Forwarded-For by default so rotating it cannot escape the source limit', async () => {
    const target = await start();
    for (let n = 0; n < 3; n++) await signin(target, phones[n], `198.51.100.${n + 1}`).expect(401);
    await signin(target, phones[3], '198.51.100.9').expect(429);
  });

  it('with TRUST_PROXY=1 each forwarded client gets its own source bucket', async () => {
    const target = await start('1');
    for (let n = 0; n < 3; n++) await signin(target, phones[n], '198.51.100.20').expect(401);
    await signin(target, phones[3], '198.51.100.20').expect(429);
    await signin(target, phones[4], '198.51.100.21').expect(401);
  });

  it('OD-243: reset-code confirmation is not capped by the request limiter; the attempt limiter decides', async () => {
    const target = await start();
    account.confirmReset.mockClear();
    for (let n = 0; n < 6; n++) {
      const answer = await request(target.getHttpServer())
        .post('/driver/auth/forgot-password/confirm')
        .send({ phone: phones[0], code: '000000', newPassword: 'Reset123A' })
        .expect(400);
      expect(answer.body.code).toBe('RESET_CODE_INVALID');
    }
    expect(account.confirmReset).toHaveBeenCalledTimes(6);
    expect(account.confirmReset).toHaveBeenLastCalledWith(expect.stringContaining(phones[0].slice(1)), '000000', 'Reset123A', expect.stringMatching(/^ip:/));
  });
});

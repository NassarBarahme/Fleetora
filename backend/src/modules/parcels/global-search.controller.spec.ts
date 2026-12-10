import { ForbiddenException, HttpException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { GlobalSearchController } from './global-search.controller.js';
import type { GlobalSearchRepository } from './global-search.repository.js';
import { SearchLimiter } from './global-search.limiter.js';

const actor = { sub: 'user-1', orgId: 'company-1', role: 'COMPANY_ADMIN', email: 'a@example.invalid' } as TokenPayload;
const empty = { companyId: 'company-1', parcels: [], merchants: [], drivers: [] };

describe('GET /search (OD-220)', () => {
  it('authorises before it counts the attempt, so a refused user never spends the limit', async () => {
    const limiter = new SearchLimiter();
    const consume = vi.spyOn(limiter, 'consume');
    const repository = { authorize: vi.fn(() => { throw new ForbiddenException(); }), search: vi.fn() } as unknown as GlobalSearchRepository;
    await expect(new GlobalSearchController(repository, limiter).find(actor, { q: 'alpha' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(consume).not.toHaveBeenCalled();
    expect(repository.search).not.toHaveBeenCalled();
  });

  it('answers 429 with the wait time after 120 searches a minute and never reads on a refused attempt', async () => {
    const limiter = new SearchLimiter(() => 5_000);
    const repository = { authorize: vi.fn(() => 'company-1'), search: vi.fn(async () => empty) } as unknown as GlobalSearchRepository;
    const controller = new GlobalSearchController(repository, limiter);
    for (let i = 0; i < 120; i++) await controller.find(actor, { q: 'alpha' });
    const refused = await controller.find(actor, { q: 'alpha' }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(HttpException);
    expect((refused as HttpException).getStatus()).toBe(429);
    expect((refused as HttpException).getResponse()).toEqual({ message: 'Too many searches. Try again shortly', retryAfterSeconds: 60 });
    expect(repository.search).toHaveBeenCalledTimes(120);
  });

  it('passes a missing term as an empty search', async () => {
    const repository = { authorize: vi.fn(() => 'company-1'), search: vi.fn(async () => empty) } as unknown as GlobalSearchRepository;
    await new GlobalSearchController(repository, new SearchLimiter()).find(actor, {});
    expect(repository.search).toHaveBeenCalledWith(actor, '');
  });
});

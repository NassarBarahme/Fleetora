import postgres from '@prisma/orm-postgres/runtime';
import { orm, type RuntimeQueryable } from '@prisma/orm-postgres/orm-client';
import { AsyncIterableResult } from '@prisma/orm-postgres/components/runtime';
import { Test } from '@nestjs/testing';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Contract } from '../../prisma/generated/contract.d';
import contractJson from '../../prisma/generated/contract.json' with { type: 'json' };
import { PrismaService } from '../prisma/prisma.service.js';
import { DriversRepository } from './drivers.repository.js';

describe('driver query isolation (offline ORM plans, no database)', () => {
  const plans: Parameters<RuntimeQueryable['execute']>[0][] = [];
  const runtime: RuntimeQueryable = {
    query<Row>(plan: Parameters<RuntimeQueryable['execute']>[0]) {
      plans.push(plan);
      return new AsyncIterableResult<Row>((async function* () {})());
    },
    async execute() {
      throw new Error('Writes forbidden in offline driver tests');
    },
  };
  const context = postgres<Contract>({ contractJson }).context;
  const client = orm<Contract>({ context, runtime });
  let repository: DriversRepository;
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      providers: [
        DriversRepository,
        { provide: PrismaService, useValue: { Worker: client.public.Worker, db: { raw: postgres<Contract>({ contractJson }).raw, runtime: () => runtime } } },
      ],
    }).compile();
    repository = module.get(DriversRepository);
  });
  beforeEach(() => {
    plans.length = 0;
  });

  function values() {
    return plans[0].ast
      .collectParamRefs()
      .flatMap((parameter) =>
        parameter.kind === 'param-ref' ? [parameter.value] : [],
      );
  }
  function assertPublicProjection() {
    const ast = JSON.stringify(plans[0].ast);
    expect(ast).toContain('companyId');
    for (const field of [
      'password',
      'refreshToken',
      'verificationToken',
      'company_memberships',
      'platform_admin_grants',
      'successRate',
      'location_events',
    ])
      expect(ast).not.toContain(field);
    expect(values().filter((value) => value === 'company-a')).toHaveLength(2);
    expect(ast).toContain('plateNumber');
    expect(ast).toContain('vehicles');
  }
  // findPage/counts use one raw SQL predicate (behaviour is exercised against real
  // PostgreSQL in test/driver-list.auth-integration.spec.ts); here only the plan.
  function rawPlan(index = 0) {
    const ast = plans[index].ast as unknown as { kind: string; parts: (string | { kind: string; value: unknown })[] };
    const text = ast.parts.map((part) => (typeof part === 'string' ? part : '$')).join('');
    const params = ast.parts.flatMap((part) => (typeof part === 'string' ? [] : [part.value]));
    return { kind: ast.kind, text, params };
  }
  it('UI-00 binds company, folded search and phone digits as parameters on a bounded page', async () => {
    await expect(
      repository.findPage('company-a', { search: " أحمد%_'", group: 'NO_VEHICLE', page: 2, pageSize: 10 }),
    ).resolves.toEqual([]);
    expect(plans).toHaveLength(1);
    const { kind, text, params } = rawPlan();
    expect(kind).toBe('raw-query');
    expect(text).toContain('FROM workers w WHERE w."companyId"=$');
    expect(text).toContain('v."companyId"=w."companyId"');
    expect(text).toContain('a."companyId"=w."companyId"');
    expect(text).toContain('s."companyId"=$');
    expect(text).toContain('ORDER BY l."fullName" ASC, l.id ASC LIMIT $ OFFSET $');
    expect(text).not.toMatch(/password|refreshToken|verificationToken|successRate/);
    expect(params.filter((value) => value === 'company-a')).toHaveLength(3);
    expect(params).toContain("احمد%_'");
    expect(params).toContain('NO_VEHICLE');
    expect(params).toEqual(expect.arrayContaining([11, 10]));
  });
  it('counts with the same company and search predicate as the list', async () => {
    await repository.findPage('company-a', { search: '0599', page: 1, pageSize: 20 }).catch(() => undefined);
    await repository.counts('company-a', { search: '0599' }).catch(() => undefined);
    const list = rawPlan(0), counts = rawPlan(1);
    const predicate = (text: string) => text.slice(0, text.indexOf('SELECT l.id') >= 0 ? text.indexOf('SELECT l.id') : text.indexOf('SELECT count'));
    expect(predicate(counts.text)).toBe(predicate(list.text));
    expect(counts.params.slice(0, 5)).toEqual(list.params.slice(0, 5));
    expect(counts.params).toContain('599');
  });
  it('keeps detail lookup constrained by company and requested ID', async () => {
    await expect(
      repository.findOne('company-a', 'driver-id'),
    ).resolves.toBeNull();
    assertPublicProjection();
    expect(values()).toContain('driver-id');
  });
});

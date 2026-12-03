import postgres from '@prisma/orm-postgres/runtime';
import { describe, expect, it } from 'vitest';
import type { Contract } from '../../prisma/generated/contract.d';
import contractJson from '../../prisma/generated/contract.json' with { type: 'json' };
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  COMPANY_OPERATIONS,
  type CompanyAccessState,
  type CompanyOperation,
  companyApprovalAllows,
  decideCompanyAccess,
  enterCompany,
} from './company-access.gate.js';

const STATES: Record<string, CompanyAccessState | null> = {
  MISSING: null,
  PENDING: { approvalStatus: 'PENDING', suspended: false, accessVersion: 0 },
  REJECTED: { approvalStatus: 'REJECTED', suspended: false, accessVersion: 0 },
  ACTIVE: { approvalStatus: 'ACTIVE', suspended: false, accessVersion: 0 },
  SUSPENDED: { approvalStatus: 'ACTIVE', suspended: true, accessVersion: 0 },
};
// Today's rules: sign-in blocks only suspension; the session lets PENDING and
// REJECTED reach the status page (OD-16); everything else needs ACTIVE.
const EXPECTED: Record<string, (op: CompanyOperation) => string | true> = {
  MISSING: () => 'MISSING',
  PENDING: (op) => (op === 'sign-in' || op === 'session' ? true : 'NOT_APPROVED'),
  REJECTED: (op) => (op === 'sign-in' || op === 'session' ? true : 'NOT_APPROVED'),
  ACTIVE: () => true,
  SUSPENDED: () => 'SUSPENDED',
};

describe('company access gate (OD-82)', () => {
  const cases = Object.keys(STATES).flatMap((state) =>
    COMPANY_OPERATIONS.map((op) => [state, op] as const),
  );
  it.each(cases)('%s company, %s operation', (state, op) => {
    const expected = EXPECTED[state](op);
    const decision = decideCompanyAccess(STATES[state], op);
    expect(decision).toEqual(
      expected === true ? { allowed: true } : { allowed: false, reason: expected },
    );
  });

  it.each(COMPANY_OPERATIONS)('%s denies a stale company access version when given', (op) => {
    expect(decideCompanyAccess(STATES.ACTIVE, op, 1)).toEqual({
      allowed: false,
      reason: 'STALE_VERSION',
    });
    expect(decideCompanyAccess(STATES.ACTIVE, op, 0)).toEqual({ allowed: true });
  });

  it('reports suspension before approval or version', () => {
    expect(
      decideCompanyAccess({ approvalStatus: 'PENDING', suspended: true, accessVersion: 3 }, 'read', 0),
    ).toEqual({ allowed: false, reason: 'SUSPENDED' });
  });

  it('fails closed on an unknown or unselected approval status', () => {
    expect(decideCompanyAccess({ suspended: false }, 'write.other')).toEqual({
      allowed: false,
      reason: 'NOT_APPROVED',
    });
    expect(decideCompanyAccess({ approvalStatus: 'UNKNOWN', suspended: false }, 'session')).toEqual({
      allowed: false,
      reason: 'NOT_APPROVED',
    });
    expect(decideCompanyAccess({ suspended: false }, 'sign-in')).toEqual({ allowed: true });
    expect(companyApprovalAllows(undefined, 'request')).toBe(false);
  });

  it.each([
    ['update', 'FOR UPDATE'],
    ['share', 'FOR SHARE'],
  ] as const)('locks the company (%s) and reads its state in the same transaction', async (lock, sql) => {
    const raw = postgres<Contract>({ contractJson }).raw;
    const events: string[] = [];
    const filters: unknown[] = [];
    const tx = {
      async execute(plan: { ast: unknown }) {
        events.push(`lock ${JSON.stringify(plan.ast)}`);
        return 1;
      },
      orm: {
        public: {
          Company: {
            where(filter: unknown) {
              filters.push(filter);
              return this;
            },
            select() {
              return this;
            },
            async first() {
              events.push('read');
              return { id: 'company-a', ...STATES.PENDING };
            },
          },
        },
      },
    };
    const prisma = { db: { raw } } as unknown as PrismaService;
    const result = await enterCompany(
      prisma,
      tx as unknown as Parameters<typeof enterCompany>[1],
      'company-a',
      'parcel.create',
      { lock, tokenVersion: 0 },
    );
    expect(events[0]).toContain('companies');
    expect(events[0]).toContain(sql);
    expect(events[1]).toBe('read');
    expect(filters).toEqual([{ id: 'company-a' }]);
    expect(result.decision).toEqual({ allowed: false, reason: 'NOT_APPROVED' });
  });
});

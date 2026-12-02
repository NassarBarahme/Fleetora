import 'temporal-polyfill/full/global';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import {
  AuthPostgresTestGuard,
  readAuthPostgresIdentity,
  requireDisposableAuthTestDatabase,
} from './auth-postgres.safety.js';

/** [company id, Hebron calendar day of its creation, expected linked version (null = Legacy v1)] */
const fixtures = [
  ['od62-legacy-active', '2026-01-16', null],
  ['od62-legacy-suspended', '2026-07-01', null],
  ['od62-custom-old-version', '2026-03-10', 'od62-custom-v1'],
] as const;

/** The data step of the assignment migration, read from its reviewed ops.json. */
function baselineDataStep() {
  const migrations = fileURLToPath(new URL('../migrations/app', import.meta.url));
  const directory = readdirSync(migrations).find((name) =>
    name.endsWith('_company_plan_assignment'),
  );
  if (!directory) throw new Error('Plan assignment migration package missing');
  const ops = JSON.parse(
    readFileSync(`${migrations}/${directory}/ops.json`, 'utf8'),
  ) as { id: string; execute: { sql: string }[] }[];
  const step = ops.find((op) => op.id === 'data.company_plan_assignments.baseline');
  if (!step) throw new Error('Assignment baseline data step missing');
  return step.execute.map((statement) => statement.sql);
}

// Asserts the outcome of migration-fixtures/07-company-plan-assignment.sql after the full chain.
describe('OD-57/OD-62 baseline plan assignment migration', () => {
  const guard = new AuthPostgresTestGuard();
  let prisma: PrismaService;
  beforeAll(async () => {
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
  });
  afterAll(async () => {
    if (prisma) {
      // The fixture's custom plan is not part of the catalogue the behaviour specs assert on
      // (e.g. "only the plans this test created"), so remove it once its migration outcome is checked.
      // RESTRICT (OD-62): the company's assignments go first, then the company, then the plan.
      guard.assertVerified();
      const orm = prisma.db.orm.public;
      await orm.CompanyPlanAssignment.where({ companyId: 'od62-custom-old-version' }).deleteAll();
      await orm.Company.where({ id: 'od62-custom-old-version' }).deleteAll();
      await orm.PlatformPlanVersion.where({ planId: 'od62-custom-plan' }).deleteAll();
      await orm.PlatformPlan.where({ id: 'od62-custom-plan' }).deleteAll();
      await prisma.db.close();
    }
  });
  async function legacyV1() {
    const plan = await prisma.db.orm.public.PlatformPlan.where({ systemKey: 'LEGACY' }).first();
    const version = plan
      ? await prisma.db.orm.public.PlatformPlanVersion.where({ planId: plan.id, version: 1 }).first()
      : null;
    if (!version) throw new Error('Legacy v1 missing');
    return version.id;
  }
  it.each(fixtures)(
    'gives %s one baseline assignment equal to its current link, starting on its Hebron creation day',
    async (id, startsOn, linked) => {
      const versionId = linked ?? (await legacyV1());
      const company = await prisma.Company.where({ id }).first();
      expect(company?.platformPlanVersionId).toBe(versionId);
      const rows = await prisma.db.orm.public.CompanyPlanAssignment.where({ companyId: id }).all();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        sequence: 1,
        planVersionId: versionId,
        previousVersionId: null,
        startsOn,
        endsOn: null,
        actorId: null,
        reason: 'Initial plan link (OD-57)',
      });
    },
  );
  it('leaves company revisions unchanged and gives every company exactly one baseline row', async () => {
    expect((await prisma.Company.where({ id: 'od62-legacy-active' }).first())?.revision).toBe(3);
    const db = new pg.Client({ connectionString: requireDisposableAuthTestDatabase(process.env).url });
    await db.connect();
    try {
      const missing = await db.query(
        `SELECT c.id FROM companies c WHERE NOT EXISTS (SELECT 1 FROM company_plan_assignments a WHERE a."companyId" = c.id)`,
      );
      expect(missing.rows).toEqual([]);
      const mismatched = await db.query(
        `SELECT c.id FROM companies c JOIN company_plan_assignments a ON a."companyId" = c.id
         WHERE a.sequence = (SELECT max(sequence) FROM company_plan_assignments b WHERE b."companyId" = c.id)
           AND a."planVersionId" IS DISTINCT FROM c."platformPlanVersionId"`,
      );
      expect(mismatched.rows).toEqual([]);
    } finally {
      await db.end();
    }
  });
  it('is idempotent: rerunning the data step adds no assignment', async () => {
    const db = new pg.Client({ connectionString: requireDisposableAuthTestDatabase(process.env).url });
    await db.connect();
    try {
      await db.query('BEGIN');
      const before = await db.query(`SELECT count(*)::int AS n FROM company_plan_assignments`);
      for (const sql of baselineDataStep()) await db.query(sql);
      const after = await db.query(`SELECT count(*)::int AS n FROM company_plan_assignments`);
      expect(after.rows[0].n).toBe(before.rows[0].n);
    } finally {
      await db.query('ROLLBACK').catch(() => undefined);
      await db.end();
    }
  });
});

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

const fixtures = [
  ['od57-active', 'PRO', 'ACTIVE', false, 3],
  ['od57-suspended', 'BASIC', 'ACTIVE', true, 2],
  ['od57-pending', 'TRIAL', 'PENDING', false, 1],
  ['od57-rejected', 'ENTERPRISE', 'REJECTED', false, 4],
  ['od57-pending-suspended', 'TRIAL', 'PENDING', true, 1],
] as const;

/** The data step of the catalogue migration, read from its reviewed ops.json. */
function catalogueDataStep() {
  const migrations = fileURLToPath(new URL('../migrations/app', import.meta.url));
  const directory = readdirSync(migrations).find((name) =>
    name.endsWith('_platform_plan_catalogue'),
  );
  if (!directory) throw new Error('Plan catalogue migration package missing');
  const ops = JSON.parse(
    readFileSync(`${migrations}/${directory}/ops.json`, 'utf8'),
  ) as { id: string; execute: { sql: string }[] }[];
  const step = ops.find((op) => op.id === 'data.platform_plans.legacy_baseline');
  if (!step) throw new Error('Legacy baseline data step missing');
  return step.execute.map((statement) => statement.sql);
}

// Asserts the outcome of migration-fixtures/06-platform-plan-catalogue.sql after the full chain.
describe('OD-17/OD-57 Legacy baseline migration', () => {
  const guard = new AuthPostgresTestGuard();
  let prisma: PrismaService;
  beforeAll(async () => {
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
  });
  afterAll(async () => {
    await prisma?.db.close();
  });
  async function legacyV1() {
    const plans = await prisma.db.orm.public.PlatformPlan.where({
      systemKey: 'LEGACY',
    }).all();
    expect(plans).toHaveLength(1);
    const versions = await prisma.db.orm.public.PlatformPlanVersion.where({
      planId: plans[0].id,
    }).all();
    expect(versions).toHaveLength(1);
    return { plan: plans[0], version: versions[0] };
  }
  it('creates exactly one Legacy plan: active, version 1, unlimited and with AR/EN names', async () => {
    const { plan, version } = await legacyV1();
    expect(plan).toMatchObject({
      status: 'ACTIVE',
      revision: 1,
      currentVersion: 1,
    });
    expect(version).toMatchObject({
      version: 1,
      nameAr: 'الباقة القديمة',
      nameEn: 'Legacy',
      maxDrivers: null,
      maxStaffUsers: null,
      maxMerchants: null,
      maxParcelsPerMonth: null,
    });
  });
  it.each(fixtures)(
    'links %s to Legacy v1 and leaves its enum, approval, suspension and revision unchanged',
    async (id, plan, approvalStatus, suspended, revision) => {
      const { version } = await legacyV1();
      expect(await prisma.Company.where({ id }).first()).toMatchObject({
        platformPlanVersionId: version.id,
        plan,
        approvalStatus,
        suspended,
        revision,
      });
    },
  );
  it('is idempotent: rerunning the data step adds no plan and changes no link', async () => {
    const before = await legacyV1();
    const db = new pg.Client({
      connectionString: requireDisposableAuthTestDatabase(process.env).url,
    });
    await db.connect();
    try {
      await db.query('BEGIN');
      for (const sql of catalogueDataStep()) await db.query(sql);
      const plans = await db.query(
        `SELECT id FROM platform_plans WHERE "systemKey" = 'LEGACY'`,
      );
      expect(plans.rows).toEqual([{ id: before.plan.id }]);
      const versions = await db.query(
        `SELECT id FROM platform_plan_versions WHERE "planId" = $1`,
        [before.plan.id],
      );
      expect(versions.rows).toEqual([{ id: before.version.id }]);
      const links = await db.query(
        `SELECT id, "platformPlanVersionId" FROM companies WHERE id LIKE 'od57-%' ORDER BY id`,
      );
      expect(
        links.rows.every(
          (row: { platformPlanVersionId: string }) =>
            row.platformPlanVersionId === before.version.id,
        ),
      ).toBe(true);
      expect(links.rows).toHaveLength(fixtures.length);
    } finally {
      await db.query('ROLLBACK').catch(() => undefined);
      await db.end();
    }
  });
});

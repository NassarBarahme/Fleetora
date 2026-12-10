import 'temporal-polyfill/full/global';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import {
  AuthPostgresTestGuard,
  readAuthPostgresIdentity,
  requireDisposableAuthTestDatabase,
} from './auth-postgres.safety.js';

/** OD-210: rows written before the sequence existed are numbered in creation order, never by chance. */
describe('OD-210 history sequence migration', () => {
  const guard = new AuthPostgresTestGuard();
  let prisma: PrismaService;
  beforeAll(async () => {
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
  });
  afterAll(async () => {
    await prisma?.db.close();
  });
  async function query<T extends pg.QueryResultRow>(sql: string, params: unknown[] = []) {
    const db = new pg.Client({ connectionString: requireDisposableAuthTestDatabase(process.env).url });
    await db.connect();
    try {
      return (await db.query<T>(sql, params)).rows;
    } finally {
      await db.end();
    }
  }

  it('numbers existing rows by time, and by physical order for equal times', async () => {
    const rows = await query<{ id: string }>(
      `SELECT id FROM company_access_events WHERE "companyId" = 'hs-company' ORDER BY "sequence"`,
    );
    expect(rows.map((row) => row.id)).toEqual(['hs-a', 'hs-b', 'hs-c', 'hs-d1', 'hs-d2']);
    const platform = await query<{ id: string }>(
      `SELECT id FROM platform_access_events WHERE id IN ('hp-early','hp-late') ORDER BY "sequence"`,
    );
    expect(platform.map((row) => row.id)).toEqual(['hp-early', 'hp-late']);
  });

  it('numbers every existing row once and continues after them for new rows', async () => {
    for (const table of ['company_access_events', 'platform_access_events', 'platform_plan_events', 'shipment_history']) {
      const [{ total, distinct, highest }] = await query<{ total: number; distinct: number; highest: number }>(
        `SELECT count(*)::int AS total, count(DISTINCT "sequence")::int AS distinct, coalesce(max("sequence"), 0)::int AS highest FROM ${table}`,
      );
      expect({ table, distinct }).toEqual({ table, distinct: total });
      expect(highest, table).toBe(total);
    }
    await query(
      `INSERT INTO company_access_events (id,"companyId","actorId",action,details) VALUES ('hs-new','hs-company','hs-actor','COMPANY_APPROVED','{}')`,
    );
    const [added] = await query<{ sequence: string }>(`SELECT "sequence"::text FROM company_access_events WHERE id = 'hs-new'`);
    const [{ previous }] = await query<{ previous: string }>(
      `SELECT max("sequence")::text AS previous FROM company_access_events WHERE id <> 'hs-new'`,
    );
    expect(BigInt(added.sequence)).toBeGreaterThan(BigInt(previous));
    await query(`DELETE FROM company_access_events WHERE id = 'hs-new'`);
  });
});

import 'temporal-polyfill/full/global';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import {
  AuthPostgresTestGuard,
  readAuthPostgresIdentity,
  requireDisposableAuthTestDatabase,
} from './auth-postgres.safety.js';

/** OD-201: existing duplicate warehouse names must not fail the migration and must be reported. */
describe('OD-201 warehouse name key migration', () => {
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

  it('keeps every pre-existing warehouse unchanged, with its name', async () => {
    const rows = await query<{ id: string; name: string }>(
      `SELECT id, name FROM warehouses WHERE "companyId" IN ('wh-co-a','wh-co-b') ORDER BY id`,
    );
    expect(rows.map((row) => [row.id, row.name])).toEqual([
      ['wh-a-depot-archived', 'Old Depot'],
      ['wh-a-depot-live', 'OLD DEPOT'],
      ['wh-a-main-1', 'Main  Hub'],
      ['wh-a-main-2', 'main hub'],
      ['wh-a-north', 'North'],
      ['wh-b-main', 'Main Hub'],
    ]);
  });
  it('keys the first warehouse of each name (live before archived, then oldest) and leaves later duplicates NULL', async () => {
    const rows = await query<{ id: string; nameKey: string | null }>(
      `SELECT id, "nameKey" FROM warehouses WHERE "companyId" IN ('wh-co-a','wh-co-b') ORDER BY id`,
    );
    expect(Object.fromEntries(rows.map((row) => [row.id, row.nameKey]))).toEqual({
      'wh-a-depot-archived': null,
      'wh-a-depot-live': 'old depot',
      'wh-a-main-1': 'main hub',
      'wh-a-main-2': null,
      'wh-a-north': 'north',
      'wh-b-main': 'main hub',
    });
  });
  it('rejects a new duplicate key in the same company at the database, but not in another company', async () => {
    const insert = (id: string, company: string, key: string) =>
      query(
        `INSERT INTO warehouses (id,"companyId",name,address,"nameKey","updatedAt") VALUES ($1,$2,'x','y',$3,now())`,
        [id, company, key],
      );
    await expect(insert('wh-dup-key', 'wh-co-a', 'north')).rejects.toMatchObject({ code: '23505' });
    await insert('wh-other-company', 'wh-co-b', 'north');
    await query(`DELETE FROM warehouses WHERE id = 'wh-other-company'`);
  });
});

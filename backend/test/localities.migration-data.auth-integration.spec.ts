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

/** The seed step of the localities migration, read from its reviewed ops.json. */
function seedStep() {
  const migrations = fileURLToPath(new URL('../migrations/app', import.meta.url));
  const directory = readdirSync(migrations).find((name) =>
    name.endsWith('_phase4_localities'),
  );
  if (!directory) throw new Error('Localities migration package missing');
  const ops = JSON.parse(
    readFileSync(`${migrations}/${directory}/ops.json`, 'utf8'),
  ) as { id: string; execute: { sql: string }[] }[];
  const step = ops.find((op) => op.id === 'data.localities.ps_localities_v1');
  if (!step) throw new Error('Locality seed step missing');
  return step.execute.map((statement) => statement.sql);
}

describe('OD-105 locality seed migration', () => {
  const guard = new AuthPostgresTestGuard();
  let prisma: PrismaService;
  beforeAll(async () => {
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
  });
  afterAll(async () => {
    await prisma?.db.close();
  });

  it('seeds all 179 ps-localities.v1 localities with their ids, names and governorates', async () => {
    const rows = await prisma.db.orm.public.Locality.where({
      sourceVersion: 'ps-localities.v1',
    }).all();
    expect(rows).toHaveLength(179);
    expect(new Set(rows.map((row) => row.id)).size).toBe(179);
    expect(rows.every((row) => row.active)).toBe(true);
    for (const region of ['west-bank', 'jerusalem', 'gaza'])
      expect(rows.filter((row) => row.region === region).length).toBeGreaterThan(10);
    for (const row of rows) {
      expect(row.nameAr).toMatch(/[؀-ۿ]/);
      expect(row.latitude).toBeGreaterThan(31.2);
      expect(row.latitude).toBeLessThan(32.6);
      expect(row.longitude).toBeGreaterThan(34.2);
      expect(row.longitude).toBeLessThan(35.6);
    }
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get('ramallah')).toMatchObject({ nameEn: 'Ramallah', nameAr: 'رام الله', governorate: 'ramallah', region: 'west-bank', latitude: 31.9038, longitude: 35.2034 });
    expect(byId.get('shuafat')).toMatchObject({ nameEn: "Shu'fat", governorate: 'jerusalem', region: 'jerusalem' });
    expect(byId.get('khan-yunis')).toMatchObject({ nameAr: 'خان يونس', governorate: 'khan-yunis', region: 'gaza' });
  });
  it('leaves existing zones without locality links', async () => {
    expect(await prisma.db.orm.public.DeliveryZoneLocality.all()).toEqual([]);
  });
  it('is idempotent: rerunning the seed adds and changes nothing', async () => {
    const db = new pg.Client({
      connectionString: requireDisposableAuthTestDatabase(process.env).url,
    });
    await db.connect();
    try {
      await db.query('BEGIN');
      const before = await db.query(`SELECT id, "nameAr", "nameEn", latitude, longitude, "createdAt" FROM localities ORDER BY id`);
      for (const sql of seedStep()) await db.query(sql);
      const after = await db.query(`SELECT id, "nameAr", "nameEn", latitude, longitude, "createdAt" FROM localities ORDER BY id`);
      expect(after.rows).toEqual(before.rows);
      expect(after.rows).toHaveLength(179);
    } finally {
      await db.query('ROLLBACK').catch(() => undefined);
      await db.end();
    }
  });
});

import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplicationContext } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { createDevSeedContext } from '../src/dev-seed/dev-seed.module.js';
import { DemoSeeder, type DemoSeedSummary } from '../src/dev-seed/demo-seeder.js';
import { BACKDATED_TABLES } from '../src/dev-seed/demo-backdate.js';
import {
  REACHABLE_STATUSES,
  demoBatches,
} from '../src/dev-seed/demo-plan.js';
import {
  AuthPostgresTestGuard,
  readAuthPostgresIdentity,
  requireDisposableAuthTestDatabase,
} from './auth-postgres.safety.js';

const password = `Demo${randomBytes(6).toString('hex')}X`;
const DAY = 86_400_000;

describe('dev seed on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  const lines: string[] = [];
  let app: INestApplicationContext, prisma: PrismaService;
  let platformEmail: string, managerEmail: string;
  let first: DemoSeedSummary, second: DemoSeedSummary;
  let companyId: string, foreignShipmentCreatedAt: string;
  const query = async <T extends pg.QueryResultRow>(
    text: string,
    values: unknown[] = [],
  ) => {
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      return (await client.query<T>(text, values)).rows;
    } finally {
      await client.end();
    }
  };
  // The disposable cluster stands in for the local Docker database here.
  const verifyTestDatabase = async (client: pg.Client) => {
    const expected = requireDisposableAuthTestDatabase(process.env);
    const row = (await client.query<{ name: string }>('SELECT current_database() AS name')).rows[0];
    if (row?.name !== expected.databaseName) throw new Error('Wrong database');
  };
  const seeder = () =>
    new DemoSeeder(app, {
      verifyDatabase: verifyTestDatabase,
      log: (line) => lines.push(line),
    });
  async function platformUser(role: 'SUPER_ADMIN' | 'COMPANY_MANAGER') {
    const email = `${randomUUID()}@example.invalid`;
    const user = await prisma.db.orm.public.User.create({
      fullName: 'Platform fixture',
      email,
      password: 'Not a production login',
      role: 'PLATFORM_ADMIN',
      isActive: true,
      isEmailVerified: true,
    });
    await prisma.db.orm.public.PlatformStaff.create({ userId: user.id, role });
    await prisma.db.orm.public.PlatformAdminGrant.create({
      userId: user.id,
      status: 'ACTIVE',
    });
    return email;
  }

  beforeAll(async () => {
    process.env.ACCESS_TOKEN_SECRET ??= randomBytes(48).toString('hex');
    process.env.REFRESH_TOKEN_SECRET ??= randomBytes(48).toString('hex');
    process.env.SALT_ROUNDS = '4';
    process.env.FRONTEND_URL = 'http://127.0.0.1:3000';
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    platformEmail = await platformUser('SUPER_ADMIN');
    managerEmail = await platformUser('COMPANY_MANAGER');
    const foreign = await prisma.Company.create({ name: 'Foreign seed fixture' });
    const merchant = await prisma.db.orm.public.Merchant.create({
      companyId: foreign.id,
      name: 'Foreign merchant',
      contactName: 'Foreign contact',
      phone: '+000000000',
      pickupAddress: 'Foreign pickup',
      city: 'Foreign city',
      activationStatus: 'ACTIVE',
      legacyActivation: true,
      currency: 'ILS',
      deliveryFeeMinor: 1500n,
      returnFeeMinor: 500n,
      feePayer: 'MERCHANT',
    });
    const requester = await prisma.User.create({
      companyId: foreign.id,
      fullName: 'Foreign operator',
      password: 'Not a production login',
      email: `${randomUUID()}@example.invalid`,
      role: 'COMPANY_ADMIN',
      isActive: true,
      isEmailVerified: true,
    });
    const shipment = await prisma.Shipment.create({
      companyId: foreign.id,
      merchantId: merchant.id,
      requestedBy: requester.id,
      trackingNumber: `FL-${randomUUID().replaceAll('-', '').toUpperCase()}`,
      recipientName: 'Foreign recipient',
      recipientPhone: '+000000001',
      city: 'Foreign city',
      destination: 'Foreign destination',
      description: 'Foreign goods',
    });
    foreignShipmentCreatedAt = (
      await query<{ at: string }>(
        `SELECT "createdAt"::text AS at FROM shipments WHERE id::text = $1`,
        [shipment.id],
      )
    )[0]!.at;
    app = await createDevSeedContext();
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.db.close();
  });

  it('refuses a platform user who is not SUPER_ADMIN', async () => {
    await expect(
      seeder().run({ platformEmail: managerEmail, password }),
    ).rejects.toThrow(/SUPER_ADMIN/);
    expect(
      await prisma.db.orm.public.Company.where({ name: 'DEMO-Company' }).first(),
    ).toBeNull();
  });

  it('seeds DEMO-Company through domain services and is idempotent', async () => {
    first = await seeder().run({ platformEmail, password });
    second = await seeder().run({ platformEmail, password });
    expect(second).toEqual(first);
    const company = await prisma.db.orm.public.Company.where({
      name: 'DEMO-Company',
    }).first();
    expect(company).toMatchObject({ approvalStatus: 'ACTIVE', suspended: false, currency: 'ILS' });
    companyId = company!.id;
    expect(first).toMatchObject({
      companyId,
      staff: 3,
      drivers: 4,
      vehicles: 3,
      merchants: 6,
      parcels: demoBatches().reduce((n, b) => n + b.parcels.length, 0),
    });
    expect(
      (await prisma.db.orm.public.Company.where({ name: 'DEMO-Company' }).all()).length,
    ).toBe(1);
  }, 600_000);

  it('creates the requested people with the provided password', async () => {
    const users = await prisma.db.orm.public.User.where({ companyId }).all();
    const staff = users.filter((u) => u.role !== 'MERCHANT');
    expect(staff.map((u) => u.role).sort()).toEqual(['ACCOUNTANT', 'COMPANY_ADMIN', 'OPERATIONS']);
    for (const user of users) {
      expect(user).toMatchObject({ isActive: true, isEmailVerified: true });
      expect(await bcrypt.compare(password, user.password)).toBe(true);
    }
    const merchants = await prisma.db.orm.public.Merchant.where({ companyId }).all();
    expect(merchants.map((m) => m.activationStatus).sort()).toEqual([
      'ACTIVE', 'ACTIVE', 'ACTIVE', 'ACTIVE', 'PENDING', 'PENDING',
    ]);
    const invitations = await prisma.db.orm.public.MerchantInvitation.where({ companyId }).all();
    expect(invitations.filter((i) => !i.acceptedAt && !i.revokedAt)).toHaveLength(1);
    const hq = await prisma.db.orm.public.CompanyHeadquarters.where({ companyId }).first();
    expect(hq?.locality).toBe('نابلس');
    const drivers = await prisma.db.orm.public.Worker.where({ companyId }).all();
    expect(drivers.filter((d) => d.vehicleId)).toHaveLength(3);
  });

  it('covers every reachable status, failed attempts, returns, pickups and COD', async () => {
    const statuses = await query<{ status: string }>(
      `SELECT DISTINCT status::text AS status FROM shipments WHERE "companyId"::text = $1`,
      [companyId],
    );
    expect(statuses.map((r) => r.status).sort()).toEqual([...REACHABLE_STATUSES].sort());
    const [counts] = await query<Record<string, string>>(
      `SELECT
        (SELECT count(*) FROM parcel_attempts WHERE "companyId"::text = $1 AND outcome = 'FAILED') AS failed,
        (SELECT count(*) FROM parcel_returns WHERE "companyId"::text = $1) AS returns,
        (SELECT count(DISTINCT status) FROM pickup_requests WHERE "companyId"::text = $1) AS "pickupStages",
        (SELECT count(*) FROM cod_collections WHERE "companyId"::text = $1) AS collections,
        (SELECT count(*) FROM cash_remittances WHERE "companyId"::text = $1) AS remittances,
        (SELECT count(*) FROM shipments WHERE "companyId"::text = $1 AND "codMinor" > 0 AND currency = 'ILS') AS cod`,
      [companyId],
    );
    expect(Number(counts!.failed)).toBeGreaterThanOrEqual(8);
    expect(Number(counts!.returns)).toBeGreaterThanOrEqual(5);
    expect(Number(counts!.pickupStages)).toBe(4);
    expect(Number(counts!.collections)).toBeGreaterThan(0);
    expect(Number(counts!.remittances)).toBeGreaterThan(0);
    expect(Number(counts!.cod) / first.parcels).toBeGreaterThan(0.75);
  });

  it('backdates each parcel and its related rows together across the last 14 days', async () => {
    const [company] = await query<{ created: Date }>(
      `SELECT "createdAt" AS created FROM companies WHERE id::text = $1`,
      [companyId],
    );
    const created = company!.created.getTime();
    const parcels = await query<{ id: string; created: Date }>(
      `SELECT id::text AS id, "createdAt" AS created FROM shipments WHERE "companyId"::text = $1`,
      [companyId],
    );
    const days = new Set(parcels.map((p) => Math.floor((created - p.created.getTime()) / DAY)));
    expect(days).toEqual(new Set(Array.from({ length: 14 }, (_, d) => d)));
    for (const parcel of parcels) expect(parcel.created.getTime()).toBeLessThan(created);
    // Order is preserved: no related event precedes its parcel or lands in the future.
    const [bounds] = await query<{ early: string; late: string; history: string }>(
      `SELECT
        (SELECT count(*) FROM shipment_history h JOIN shipments s ON s.id = h."shipmentId"
           WHERE s."companyId"::text = $1 AND h."occurredAt" < s."createdAt") AS early,
        (SELECT count(*) FROM shipment_history h JOIN shipments s ON s.id = h."shipmentId"
           WHERE s."companyId"::text = $1 AND h."occurredAt" > s."createdAt" + interval '1 hour') AS history,
        (SELECT count(*) FROM parcel_attempts a JOIN shipments s ON s.id = a."shipmentId"
           WHERE s."companyId"::text = $1 AND (a."createdAt" < s."createdAt" OR a."createdAt" > $2::timestamptz)) AS late`,
      [companyId, new Date(created).toISOString()],
    );
    expect(bounds).toEqual({ early: '0', late: '0', history: '0' });
    const [pickups] = await query<{ stale: string }>(
      `SELECT count(*) AS stale FROM pickup_requests WHERE "companyId"::text = $1 AND "createdAt" >= $2::timestamptz`,
      [companyId, new Date(created).toISOString()],
    );
    expect(pickups!.stale).toBe('0');
    const [foreign] = await query<{ at: string }>(
      `SELECT "createdAt"::text AS at FROM shipments WHERE "companyId"::text <> $1 AND "recipientName" = 'Foreign recipient'`,
      [companyId],
    );
    expect(foreign!.at).toBe(foreignShipmentCreatedAt);
  });

  it('shifts every timestamp column of the parcel-related tables', async () => {
    const rows = await query<{ table: string; column: string }>(
      `SELECT table_name AS table, column_name AS column FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ANY($1::text[])
          AND data_type IN ('timestamp with time zone', 'timestamp without time zone')`,
      [BACKDATED_TABLES.map((t) => t.table)],
    );
    expect(rows.length).toBeGreaterThan(15);
    const ids = (
      await query<{ id: string }>(
        `SELECT id::text AS id FROM shipments WHERE "companyId"::text = $1`,
        [companyId],
      )
    ).map((r) => r.id);
    const pickups = (
      await query<{ id: string }>(
        `SELECT id::text AS id FROM pickup_requests WHERE "companyId"::text = $1`,
        [companyId],
      )
    ).map((r) => r.id);
    // Requested pickup windows are plans, not events; every event column must predate the company.
    const windows = new Set(['preferredFrom', 'preferredTo', 'proposedFrom', 'proposedTo', 'confirmedFrom', 'confirmedTo']);
    const populated = new Set<string>();
    for (const { table, column } of rows) {
      if (windows.has(column)) continue;
      const scope = BACKDATED_TABLES.find((t) => t.table === table)!.match;
      const [row] = await query<{ total: string; late: string }>(
        `SELECT count("${column}") AS total,
                count(*) FILTER (WHERE "${column}" >= (SELECT "createdAt" FROM companies WHERE id::text = $1)) AS late
           FROM "${table}" WHERE (${scope})
            AND cardinality($2::text[]) >= 0 AND cardinality($3::text[]) >= 0`,
        [companyId, ids, pickups],
      );
      expect({ table, column, late: row!.late }).toEqual({ table, column, late: '0' });
      if (Number(row!.total) > 0) populated.add(table);
    }
    for (const table of ['shipments', 'shipment_history', 'parcel_attempts', 'parcel_returns', 'cod_collections', 'cash_remittances', 'merchant_ledger_entries', 'pickup_requests', 'pickup_parcels', 'merchant_access_events', 'monetary_requests'])
      expect(populated).toContain(table);
  });

  it('never prints the password', () => {
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).not.toContain(password);
  });
});

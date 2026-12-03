import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplicationContext } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import pg from 'pg';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { createDevSeedContext } from '../src/dev-seed/dev-seed.module.js';
import { DemoSeeder, type DemoSeedSummary } from '../src/dev-seed/demo-seeder.js';
import { BACKDATED_TABLES } from '../src/dev-seed/demo-backdate.js';
import {
  DEMO_ZONES,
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
  let platformEmail: string, revokedEmail: string;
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
  async function platformUser(grant: 'ACTIVE' | 'REVOKED') {
    const email = `${randomUUID()}@example.invalid`;
    const user = await prisma.db.orm.public.User.create({
      fullName: 'Platform fixture',
      email,
      password: 'Not a production login',
      role: 'PLATFORM_ADMIN',
      isActive: true,
      isEmailVerified: true,
    });
    await prisma.db.orm.public.PlatformStaff.create({
      userId: user.id,
      role: 'SUPER_ADMIN',
    });
    await prisma.db.orm.public.PlatformAdminGrant.create({
      userId: user.id,
      status: grant,
      revokedAt: grant === 'REVOKED' ? Temporal.Now.instant() : null,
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
    platformEmail = await platformUser('ACTIVE');
    revokedEmail = await platformUser('REVOKED');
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
    await guard.teardown(
      async () => {
        await guard.verify(() => readAuthPostgresIdentity(prisma));
        // Account phones are global. Release our demo activation before other
        // suites reuse their own phone fixtures in this disposable database.
        if (first)
          await prisma.db.orm.public.DriverAccount.where({
            companyId: first.companyId,
          }).deleteAll();
      },
      async () => {
        try {
          await app?.close();
        } finally {
          await prisma?.db.close();
        }
      },
    );
  });

  it('refuses a platform user without active SUPER_ADMIN access', async () => {
    await expect(
      seeder().run({ platformEmail: revokedEmail, password }),
    ).rejects.toThrow(/SUPER_ADMIN/);
    expect(
      await prisma.db.orm.public.Company.where({ name: 'DEMO-Company' }).first(),
    ).toBeNull();
  });

  it('seeds DEMO-Company through domain services and is idempotent', async () => {
    first = await seeder().run({ platformEmail, password });
    const timeline = () =>
      query(
        `SELECT (SELECT "createdAt"::text FROM companies WHERE id::text = $1) AS company,
                (SELECT string_agg("createdAt"::text, ',' ORDER BY id) FROM shipments WHERE "companyId"::text = $1) AS parcels,
                (SELECT string_agg(h."occurredAt"::text, ',' ORDER BY h.id) FROM shipment_history h
                   JOIN shipments s ON s.id = h."shipmentId" WHERE s."companyId"::text = $1) AS events`,
        [first.companyId],
      );
    const before = await timeline();
    // An older/interrupted seed can leave an existing merchant with the wrong
    // city. Rerunning must repair it without duplicating operational records.
    const existing = await prisma.db.orm.public.Merchant.where({ companyId: first.companyId }).first();
    await prisma.db.orm.public.Merchant.where({ companyId: first.companyId, id: existing!.id }).update({ city: 'Wrong demo city' });
    second = await seeder().run({ platformEmail, password });
    expect(second).toEqual(first);
    // A rerun moves nothing: every timestamp stays where the first run put it.
    expect(await timeline()).toEqual(before);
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
      merchants: 7,
      parcels: demoBatches().reduce((n, b) => n + b.parcels.length, 0),
    });
    expect(
      (await prisma.db.orm.public.Company.where({ name: 'DEMO-Company' }).all()).length,
    ).toBe(1);
  }, 600_000);

  it('creates the requested people with the provided password', async () => {
    const users = await prisma.db.orm.public.User.where({ companyId }).all();
    const staff = users.filter((u) => u.role !== 'MERCHANT' && u.role !== 'DRIVER');
    expect(staff.map((u) => u.role).sort()).toEqual(['ACCOUNTANT', 'COMPANY_ADMIN', 'OPERATIONS']);
    for (const user of users) {
      expect(user).toMatchObject({ isActive: true, isEmailVerified: true });
      expect(await bcrypt.compare(password, user.password)).toBe(true);
    }
    const merchants = await prisma.db.orm.public.Merchant.where({ companyId }).all();
    expect(merchants.map((m) => m.activationStatus).sort()).toEqual([
      'ACTIVE', 'ACTIVE', 'ACTIVE', 'ACTIVE', 'ACTIVE', 'PENDING', 'PENDING',
    ]);
    const invitations = await prisma.db.orm.public.MerchantInvitation.where({ companyId }).all();
    expect(invitations.filter((i) => !i.acceptedAt && !i.revokedAt)).toHaveLength(1);
    const hq = await prisma.db.orm.public.CompanyHeadquarters.where({ companyId }).first();
    expect(hq?.locality).toBe('نابلس');
    const drivers = await prisma.db.orm.public.Worker.where({ companyId }).all();
    expect(drivers.filter((d) => d.vehicleId)).toHaveLength(3);
  });

  it('links every demo zone to its own town, once (OD-105)', async () => {
    const zones = await prisma.db.orm.public.DeliveryZone.where({ companyId }).all();
    expect(zones.map((zone) => zone.city).sort()).toEqual(DEMO_ZONES.map((zone) => zone.city).sort());
    const links = await prisma.db.orm.public.DeliveryZoneLocality.where({ companyId }).all();
    expect(links).toHaveLength(DEMO_ZONES.length);
    for (const zone of zones) {
      const own = links.filter((link) => link.zoneId === zone.id);
      expect(own).toHaveLength(1);
      const town = await prisma.db.orm.public.Locality.where({ id: own[0]!.localityId }).first();
      expect(town?.nameAr).toBe(zone.city);
    }
  });

  it('persists consistent pickup cities, an activated driver and an active merchant with zero parcels', async () => {
    const merchants = await prisma.db.orm.public.Merchant.where({ companyId }).all();
    for (const merchant of merchants)
      expect(merchant.pickupAddress).toContain(merchant.city);
    const shipments = await prisma.db.orm.public.Shipment.where({ companyId }).all();
    expect(merchants.some((merchant) => merchant.activationStatus === 'ACTIVE' && merchant.active && !shipments.some((parcel) => parcel.merchantId === merchant.id))).toBe(true);
    const accounts = await prisma.db.orm.public.DriverAccount.where({ companyId }).all();
    expect(accounts).toHaveLength(1);
    const user = await prisma.db.orm.public.User.where({ companyId, id: accounts[0]!.userId }).first();
    expect(user).toMatchObject({ role: 'DRIVER', isActive: true });
    expect(await bcrypt.compare(password, user!.password)).toBe(true);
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

  it('places the tenant setup 16 days ago, before every merchant and parcel event', async () => {
    const [timeline] = await query<Record<string, string | boolean>>(
      `WITH ref AS (
         SELECT min("createdAt") AS at FROM company_access_events
          WHERE "companyId"::text = $1 AND action = 'COMPANY_CREATED'
       ), company AS (SELECT "createdAt" AS at FROM companies WHERE id::text = $1),
       first_parcel AS (SELECT min("createdAt") AS at FROM shipments WHERE "companyId"::text = $1)
       SELECT
         (SELECT at FROM company) = (SELECT at FROM ref) - interval '16 days' AS "sixteenDays",
         (SELECT count(*) FROM shipments s JOIN merchants m ON m.id = s."merchantId"
            WHERE s."companyId"::text = $1 AND (s."createdAt" < m."createdAt" OR s."createdAt" < (SELECT at FROM company))) AS "parcelBeforeOwner",
         (SELECT count(*) FROM shipment_history h JOIN shipments s ON s.id = h."shipmentId" JOIN merchants m ON m.id = s."merchantId"
            WHERE s."companyId"::text = $1 AND (h."occurredAt" < m."createdAt" OR h."occurredAt" < s."createdAt")) AS "eventBeforeOwner",
         (SELECT count(*) FROM users WHERE "companyId"::text = $1
            AND ("createdAt" < (SELECT at FROM company) OR "createdAt" >= (SELECT at FROM first_parcel))) AS users,
         (SELECT count(*) FROM merchants WHERE "companyId"::text = $1
            AND ("createdAt" < (SELECT at FROM company) OR "createdAt" >= (SELECT at FROM first_parcel)
              OR "agreementAcceptedAt" >= (SELECT at FROM first_parcel))) AS merchants,
         (SELECT count(*) FROM workers WHERE "companyId"::text = $1 AND "createdAt" >= (SELECT at FROM first_parcel)) AS workers,
         (SELECT count(*) FROM vehicles WHERE "companyId"::text = $1 AND "createdAt" >= (SELECT at FROM first_parcel)) AS vehicles,
         (SELECT count(*) FROM warehouses WHERE "companyId"::text = $1 AND "createdAt" >= (SELECT at FROM first_parcel)) AS warehouses,
         (SELECT count(*) FROM merchant_invitations WHERE "companyId"::text = $1 AND "acceptedAt" IS NOT NULL
            AND ("createdAt" >= (SELECT at FROM first_parcel) OR "acceptedAt" >= (SELECT at FROM first_parcel))) AS invitations,
         (SELECT count(*) FROM staff_invitations WHERE "companyId"::text = $1 AND "acceptedAt" >= (SELECT at FROM first_parcel)) AS "staffInvitations"`,
      [companyId],
    );
    expect(timeline).toEqual({
      sixteenDays: true,
      parcelBeforeOwner: '0',
      eventBeforeOwner: '0',
      users: '0',
      merchants: '0',
      workers: '0',
      vehicles: '0',
      warehouses: '0',
      invitations: '0',
      staffInvitations: '0',
    });
  });

  it('spreads parcels over the last 14 days including active work today', async () => {
    const [reference] = await query<{ at: Date }>(
      `SELECT min("createdAt") AS at FROM company_access_events WHERE "companyId"::text = $1 AND action = 'COMPANY_CREATED'`,
      [companyId],
    );
    const ref = reference!.at.getTime();
    const parcels = await query<{ created: Date; status: string; today: boolean }>(
      `SELECT "createdAt" AS created, status::text AS status, "createdAt"::date = CURRENT_DATE AS today
         FROM shipments WHERE "companyId"::text = $1`,
      [companyId],
    );
    const days = new Set(parcels.map((p) => Math.floor((ref - p.created.getTime()) / DAY)));
    expect(days).toEqual(new Set(Array.from({ length: 14 }, (_, d) => d)));
    const planned = demoBatches()
      .filter((b) => b.daysAgo === 0)
      .reduce((n, b) => n + b.parcels.length, 0);
    const today = parcels.filter((p) => p.today);
    expect(today.length).toBeGreaterThanOrEqual(planned);
    for (const status of ['CREATED', 'ASSIGNED', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY'])
      expect(today.map((p) => p.status)).toContain(status);
    const [pickup] = await query<{ count: string }>(
      `SELECT count(*) FROM pickup_requests WHERE "companyId"::text = $1 AND status = 'REQUESTED' AND "createdAt"::date = CURRENT_DATE`,
      [companyId],
    );
    expect(Number(pickup!.count)).toBeGreaterThan(0);
    const [foreign] = await query<{ at: string }>(
      `SELECT "createdAt"::text AS at FROM shipments WHERE "companyId"::text <> $1 AND "recipientName" = 'Foreign recipient'`,
      [companyId],
    );
    expect(foreign!.at).toBe(foreignShipmentCreatedAt);
  });

  it('keeps every event column of the parcel tables inside the company lifetime', async () => {
    const rows = await query<{ table: string; column: string }>(
      `SELECT table_name AS table, column_name AS column FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ANY($1::text[])
          AND data_type IN ('timestamp with time zone', 'timestamp without time zone')`,
      [BACKDATED_TABLES.map((t) => t.table)],
    );
    expect(rows.length).toBeGreaterThan(15);
    const ids = (
      await query<{ id: string }>(`SELECT id::text AS id FROM shipments WHERE "companyId"::text = $1`, [companyId])
    ).map((r) => r.id);
    const pickups = (
      await query<{ id: string }>(`SELECT id::text AS id FROM pickup_requests WHERE "companyId"::text = $1`, [companyId])
    ).map((r) => r.id);
    // Requested pickup windows are plans, not events.
    const windows = new Set(['preferredFrom', 'preferredTo', 'proposedFrom', 'proposedTo', 'confirmedFrom', 'confirmedTo']);
    const populated = new Set<string>();
    for (const { table, column } of rows) {
      if (windows.has(column)) continue;
      const scope = BACKDATED_TABLES.find((t) => t.table === table)!.match;
      const [row] = await query<{ total: string; outside: string }>(
        `SELECT count("${column}") AS total,
                count(*) FILTER (WHERE "${column}" < (SELECT "createdAt" FROM companies WHERE id::text = $1)
                                    OR "${column}" > now()) AS outside
           FROM "${table}" WHERE (${scope})
            AND cardinality($2::text[]) >= 0 AND cardinality($3::text[]) >= 0`,
        [companyId, ids, pickups],
      );
      expect({ table, column, outside: row!.outside }).toEqual({ table, column, outside: '0' });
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

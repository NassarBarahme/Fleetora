import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { ParcelStore } from '../src/modules/parcels/parcel-store.js';
import { ParcelLedger } from '../src/modules/parcels/parcel-ledger.js';
import { ParcelFinanceRepository } from '../src/modules/parcels/parcel-finance.repository.js';
import { recordCodCollection } from '../src/modules/parcels/cod-collection.js';
import type { TokenPayload } from '../src/modules/auth/token/token.payload.js';
import {
  AuthPostgresTestGuard,
  readAuthPostgresIdentity,
} from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';

type Payer = 'MERCHANT' | 'CUSTOMER';
type Mode = 'LEGACY' | 'FINAL_INCLUSIVE';

/**
 * Characterization of the staff COD collection (POST /parcels/collections,
 * ParcelFinanceRepository.collect): rows written, response, error order,
 * idempotency, rollback and concurrency. Written against the code before the
 * collection write was extracted into one helper (OD-144, OD-149 PR 1) and
 * kept unchanged after it, so both produce identical results.
 */
describe('COD collection characterization (OD-149 PR 1) on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  const companies: string[] = [];
  let prisma: PrismaService;
  let store: ParcelStore;
  let finance: ParcelFinanceRepository;
  let actor: TokenPayload;
  let foreign: TokenPayload;
  let workerId: string;

  const orm = () => prisma.db.orm.public;

  async function company(name: string, currency = 'ILS'): Promise<TokenPayload> {
    const row = await prisma.Company.create({ name, currency });
    companies.push(row.id);
    const user = await prisma.User.create({
      companyId: row.id,
      fullName: `${name} administrator`,
      role: 'COMPANY_ADMIN',
      password: randomUUID(),
      isActive: true,
      isEmailVerified: true,
    });
    return { sub: user.id, orgId: row.id, email: '', role: 'COMPANY_ADMIN' };
  }

  async function merchant(
    owner: TokenPayload,
    fields: { currency?: string; feePayer?: Payer; activationStatus?: 'ACTIVE' | 'PENDING' } = {},
  ) {
    return orm().Merchant.create({
      companyId: owner.orgId,
      name: 'Fictional boutique',
      contactName: 'Owner',
      phone: '0591234567',
      pickupAddress: 'Pickup address',
      city: 'Nablus',
      currency: fields.currency ?? 'ILS',
      deliveryFeeMinor: 1500n,
      returnFeeMinor: 0n,
      feePayer: fields.feePayer ?? 'MERCHANT',
      activationStatus: fields.activationStatus ?? 'ACTIVE',
      legacyActivation: (fields.activationStatus ?? 'ACTIVE') === 'ACTIVE',
    });
  }

  async function parcel(
    owner: TokenPayload,
    merchantId: string | null,
    fields: {
      status?: 'DELIVERED' | 'OUT_FOR_DELIVERY';
      currency?: string;
      codMinor?: bigint;
      deliveryFeeMinor?: bigint;
      serviceFeeMinor?: bigint;
      feePayer?: Payer;
      pricingMode?: Mode;
      workerId?: string | null;
    } = {},
  ) {
    // FINAL_INCLUSIVE needs its pricing snapshot (merchant pays, no service fee).
    const snapshot =
      fields.pricingMode === 'FINAL_INCLUSIVE'
        ? {
            deliveryZoneId: (
              await orm().DeliveryZone.create({
                companyId: owner.orgId,
                name: `Fixture zone ${randomUUID()}`,
                city: 'Nablus',
                baseFeeMinor: 1500n,
              })
            ).id,
            pricingPlanId: (
              await orm().MerchantPlan.create({
                companyId: owner.orgId,
                name: `Fixture plan ${randomUUID()}`,
              })
            ).id,
            pricingPlanVersion: '1',
            baseDeliveryFeeMinor: 1500n,
            discountMinor: 0n,
            promotionDiscountMinor: 0n,
            collectionMode: 'COD' as const,
          }
        : {};
    return prisma.Shipment.create({
      ...snapshot,
      companyId: owner.orgId,
      requestedBy: owner.sub,
      merchantId,
      workerId: fields.workerId === undefined ? workerId : fields.workerId,
      status: fields.status ?? 'DELIVERED',
      custody: 'CUSTOMER',
      recipientName: 'Fictional recipient',
      recipientPhone: '+970599123456',
      destination: 'Nablus, Rafidia Street',
      currency: fields.currency ?? 'ILS',
      codMinor: fields.codMinor ?? 10000n,
      deliveryFeeMinor: fields.deliveryFeeMinor ?? 1500n,
      serviceFeeMinor: fields.serviceFeeMinor ?? 200n,
      feePayer: fields.feePayer ?? 'MERCHANT',
      pricingMode: fields.pricingMode ?? 'LEGACY',
    });
  }

  const request = (parcelId: string, amount: string, extra: Record<string, string> = {}) => ({
    parcelId,
    amount,
    method: 'CASH' as const,
    idempotencyKey: randomUUID(),
    ...extra,
  });

  /** Everything collect() may write for one parcel. */
  async function written(owner: TokenPayload, shipmentId: string) {
    const companyId = owner.orgId;
    return {
      collections: await orm().CodCollection.where({ companyId, shipmentId }).all(),
      ledger: await orm().MerchantLedgerEntry.where({ companyId, shipmentId }).all(),
      history: await orm().ShipmentHistory.where({ shipmentId }).all(),
      requests: await orm().MonetaryRequest.where({ companyId }).all(),
      parcel: await orm().Shipment.where({ companyId, id: shipmentId }).first(),
    };
  }

  async function expectNothingWritten(owner: TokenPayload, shipmentId: string, before: Awaited<ReturnType<typeof written>>) {
    const after = await written(owner, shipmentId);
    expect(after.collections).toHaveLength(before.collections.length);
    expect(after.ledger).toHaveLength(before.ledger.length);
    expect(after.history).toHaveLength(before.history.length);
    expect(after.requests).toHaveLength(before.requests.length);
    expect(after.parcel?.revision).toBe(before.parcel?.revision);
    expect(after.parcel?.status).toBe(before.parcel?.status);
  }

  async function cleanup() {
    guard.assertVerified();
    for (const companyId of companies) {
      await orm().CashRemittance.where({ companyId }).deleteAll();
      await orm().MerchantLedgerEntry.where({ companyId }).deleteAll();
      await orm().CodCollection.where({ companyId }).deleteAll();
      await orm().MonetaryRequest.where({ companyId }).deleteAll();
      const shipments = await orm().Shipment.where({ companyId }).select('id').all();
      if (shipments.length)
        await orm().ShipmentHistory.where((h) => h.shipmentId.in(shipments.map((s) => s.id))).deleteAll();
      await orm().Shipment.where({ companyId }).deleteAll();
      await orm().MerchantPlan.where({ companyId }).deleteAll();
      await orm().DeliveryZone.where({ companyId }).deleteAll();
      await orm().Merchant.where({ companyId }).deleteAll();
      await orm().Worker.where({ companyId }).deleteAll();
      await orm().User.where({ companyId }).deleteAll();
      await deleteCompanySubscriptionRows(prisma, { id: companyId });
      await orm().Company.where({ id: companyId }).delete();
    }
    companies.length = 0;
  }

  beforeAll(async () => {
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    store = new ParcelStore(prisma);
    finance = new ParcelFinanceRepository(store, new ParcelLedger(store));
  });
  beforeEach(async () => {
    await cleanup();
    actor = await company('COD characterization fixture');
    foreign = await company('Foreign COD characterization fixture');
    workerId = (
      await prisma.Worker.create({
        companyId: actor.orgId,
        fullName: 'Fixture driver',
        phone: '0599000001',
        status: 'OFFLINE',
      })
    ).id;
  });
  afterAll(async () => {
    if (prisma) {
      await cleanup();
      await prisma.db.close();
    }
  });

  it('writes one collection, one GOODS entry, one COD_COLLECTED history row and the idempotency record; returns the collection', async () => {
    const shop = await merchant(actor);
    const row = await parcel(actor, shop.id);
    const input = request(row.id, '100.00', { reference: 'R-1', notes: 'Counted twice' });
    const result = await finance.collect(actor, input);
    const after = await written(actor, row.id);
    expect(after.collections).toHaveLength(1);
    const collection = after.collections[0];
    expect(collection).toMatchObject({
      companyId: actor.orgId,
      shipmentId: row.id,
      merchantId: shop.id,
      workerId,
      currency: 'ILS',
      amountMinor: 10000n,
      goodsMinor: 10000n,
      method: 'CASH',
      reference: 'R-1',
      notes: 'Counted twice',
      recordedBy: actor.sub,
    });
    expect(after.ledger).toEqual([
      expect.objectContaining({
        merchantId: shop.id,
        collectionId: collection.id,
        currency: 'ILS',
        kind: 'GOODS',
        amountMinor: 10000n,
        reason: 'Goods COD collected; awaiting company remittance',
        actorId: actor.sub,
        postingKey: `GOODS:${row.id}`,
      }),
    ]);
    expect(after.history).toEqual([
      expect.objectContaining({ event: 'COD_COLLECTED', actorId: actor.sub, note: 'R-1' }),
    ]);
    expect(after.requests).toEqual([
      expect.objectContaining({ key: input.idempotencyKey, resultId: collection.id }),
    ]);
    expect(result).toMatchObject({ companyId: actor.orgId, collection: { id: collection.id } });
    expect(result).toEqual(await finance.collection(actor, collection.id));
  });

  it('collectionTotal(): customer-paid LEGACY fees are collected, FINAL_INCLUSIVE and merchant-paid are not', async () => {
    const shop = await merchant(actor);
    const cases: Array<{ fields: Parameters<typeof parcel>[2]; amount: string; minor: bigint }> = [
      { fields: { feePayer: 'MERCHANT', pricingMode: 'LEGACY' }, amount: '100.00', minor: 10000n },
      { fields: { feePayer: 'CUSTOMER', pricingMode: 'LEGACY' }, amount: '117.00', minor: 11700n },
      // FINAL_INCLUSIVE is always merchant-paid with no service fee (database constraint).
      {
        fields: { feePayer: 'MERCHANT', pricingMode: 'FINAL_INCLUSIVE', serviceFeeMinor: 0n },
        amount: '100.00',
        minor: 10000n,
      },
    ];
    for (const { fields, amount, minor } of cases) {
      const row = await parcel(actor, shop.id, fields);
      await finance.collect(actor, request(row.id, amount));
      const after = await written(actor, row.id);
      expect(after.collections[0], `${fields?.feePayer} ${fields?.pricingMode}`).toMatchObject({ amountMinor: minor, goodsMinor: 10000n });
      // The GOODS entry is the goods part only, whoever pays the fees.
      expect(after.ledger[0]?.amountMinor).toBe(10000n);
    }
  });

  it('exactness: JOD "5.250" and "5.25" match 5250, "5.2501" is refused; ILS "12.5"; BigInt above 2^53', async () => {
    const jodActor = await company('JOD fixture', 'JOD');
    const jodWorker = await prisma.Worker.create({ companyId: jodActor.orgId, fullName: 'JOD driver', phone: '0599000002', status: 'OFFLINE' });
    const jod = await merchant(jodActor, { currency: 'JOD' });
    for (const amount of ['5.250', '5.25']) {
      const row = await parcel(jodActor, jod.id, { currency: 'JOD', codMinor: 5250n, workerId: jodWorker.id });
      await finance.collect(jodActor, request(row.id, amount));
      expect((await written(jodActor, row.id)).collections[0]?.amountMinor).toBe(5250n);
    }
    const refused = await parcel(jodActor, jod.id, { currency: 'JOD', codMinor: 5250n, workerId: jodWorker.id });
    const before = await written(jodActor, refused.id);
    await expect(finance.collect(jodActor, request(refused.id, '5.2501'))).rejects.toMatchObject({
      status: 400,
      message: 'Invalid monetary amount or currency',
    });
    await expectNothingWritten(jodActor, refused.id, before);

    const shop = await merchant(actor);
    const ils = await parcel(actor, shop.id, { codMinor: 1250n });
    await finance.collect(actor, request(ils.id, '12.5'));
    expect((await written(actor, ils.id)).collections[0]?.amountMinor).toBe(1250n);

    const big = 2n ** 53n + 7n; // 9007199254740999 agorot
    const large = await parcel(actor, shop.id, { codMinor: big });
    await finance.collect(actor, request(large.id, '90071992547409.99'));
    const after = await written(actor, large.id);
    expect(after.collections[0]?.amountMinor).toBe(big);
    expect(after.ledger[0]?.amountMinor).toBe(big);
  });

  it('partial, over and zero amounts are refused with nothing written', async () => {
    const shop = await merchant(actor);
    const row = await parcel(actor, shop.id);
    const before = await written(actor, row.id);
    for (const amount of ['99.99', '100.01', '50.00', '0.00']) {
      await expect(finance.collect(actor, request(row.id, amount)), amount).rejects.toMatchObject({
        status: 400,
        message: 'Only the exact full amount is supported',
      });
    }
    await expectNothingWritten(actor, row.id, before);
    // Nothing to collect at all is refused too.
    const free = await parcel(actor, shop.id, { codMinor: 0n });
    await expect(finance.collect(actor, request(free.id, '0.00'))).rejects.toMatchObject({ status: 400 });
  });

  it('error order: parcel, merchant, merchant active, delivered, amount, existing collection', async () => {
    const pending = await merchant(actor, { activationStatus: 'PENDING' });
    const shop = await merchant(actor);
    await expect(finance.collect(actor, request(randomUUID(), '100.00'))).rejects.toMatchObject({
      status: 404,
      message: 'Parcel not found',
    });
    const orphan = await parcel(actor, null);
    await expect(finance.collect(actor, request(orphan.id, '100.00'))).rejects.toMatchObject({
      status: 404,
      message: 'Parcel not found',
    });
    // Inactive merchant wins over "not delivered" and over a wrong amount.
    const both = await parcel(actor, pending.id, { status: 'OUT_FOR_DELIVERY' });
    await expect(finance.collect(actor, request(both.id, '1.00'))).rejects.toMatchObject({
      status: 409,
      message: 'Merchant is pending activation: its owner must accept the invitation and agreement',
    });
    // Not delivered wins over a wrong amount.
    const undelivered = await parcel(actor, shop.id, { status: 'OUT_FOR_DELIVERY' });
    await expect(finance.collect(actor, request(undelivered.id, '1.00'))).rejects.toMatchObject({
      status: 409,
      message: 'Only delivered parcels can be collected',
    });
    // A wrong amount wins over an existing collection.
    const done = await parcel(actor, shop.id);
    await finance.collect(actor, request(done.id, '100.00'));
    await expect(finance.collect(actor, request(done.id, '1.00'))).rejects.toMatchObject({ status: 400 });
    await expect(finance.collect(actor, request(done.id, '100.00'))).rejects.toMatchObject({
      status: 409,
      message: 'Collection already recorded',
    });
    expect((await written(actor, done.id)).collections).toHaveLength(1);
  });

  it('idempotency: the same key and body replays the same result; the same key with another body is refused', async () => {
    const shop = await merchant(actor);
    const row = await parcel(actor, shop.id);
    const input = request(row.id, '100.00');
    const first = await finance.collect(actor, input);
    expect(await finance.collect(actor, input)).toEqual(first);
    await expect(finance.collect(actor, { ...input, reference: 'changed' })).rejects.toMatchObject({
      status: 409,
      message: 'Idempotency key belongs to a different request',
    });
    const after = await written(actor, row.id);
    expect(after.collections).toHaveLength(1);
    expect(after.ledger).toHaveLength(1);
    expect(after.history).toHaveLength(1);
  });

  it('cross-tenant: another company cannot collect the parcel (404) and nothing is written', async () => {
    const shop = await merchant(actor);
    const row = await parcel(actor, shop.id);
    const before = await written(actor, row.id);
    await expect(finance.collect(foreign, request(row.id, '100.00'))).rejects.toMatchObject({ status: 404 });
    await expectNothingWritten(actor, row.id, before);
  });

  it('rollback: a ledger failure leaves no collection, history or idempotency record', async () => {
    const shop = await merchant(actor);
    const row = await parcel(actor, shop.id);
    // Occupies the GOODS posting key so the ledger insert fails inside the write.
    const blocker = await orm().MerchantLedgerEntry.create({
      companyId: actor.orgId,
      merchantId: shop.id,
      shipmentId: row.id,
      currency: 'ILS',
      kind: 'ADJUSTMENT',
      amountMinor: 1n,
      reason: 'Fixture blocker',
      actorId: actor.sub,
      postingKey: `GOODS:${row.id}`,
    });
    const before = await written(actor, row.id);
    const input = request(row.id, '100.00');
    await expect(finance.collect(actor, input)).rejects.toBeDefined();
    await expectNothingWritten(actor, row.id, before);
    await orm().MerchantLedgerEntry.where({ companyId: actor.orgId, id: blocker.id }).delete();
    await finance.collect(actor, input);
    expect((await written(actor, row.id)).collections).toHaveLength(1);
  });

  it('concurrency: parallel same key and parallel different keys give exactly one collection', async () => {
    const shop = await merchant(actor);
    const same = await parcel(actor, shop.id);
    const input = request(same.id, '100.00');
    const replays = await Promise.allSettled([finance.collect(actor, input), finance.collect(actor, input)]);
    const fulfilled = replays.filter((r) => r.status === 'fulfilled');
    expect(fulfilled.length).toBeGreaterThanOrEqual(1);
    for (const r of fulfilled) expect(r.value).toEqual(fulfilled[0].value);
    expect((await written(actor, same.id)).collections).toHaveLength(1);

    const different = await parcel(actor, shop.id);
    const results = await Promise.allSettled([
      finance.collect(actor, request(different.id, '100.00')),
      finance.collect(actor, request(different.id, '100.00')),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const after = await written(actor, different.id);
    expect(after.collections).toHaveLength(1);
    expect(after.ledger).toHaveLength(1);
  });
  it('recordCodCollection() alone writes the same rows as collect(), driver = parcel.workerId, state rule after the merchant check', async () => {
    const shop = await merchant(actor);
    const viaCollect = await parcel(actor, shop.id);
    await finance.collect(actor, request(viaCollect.id, '100.00', { reference: 'R' }));
    // The delivery paths collect a parcel that is not DELIVERED yet.
    const viaHelper = await parcel(actor, shop.id, { status: 'OUT_FOR_DELIVERY' });
    const id = await prisma.db.transaction(async (tx) => {
      const row = await tx.orm.public.Shipment.where({ companyId: actor.orgId, id: viaHelper.id }).first();
      return recordCodCollection(store, tx, actor.orgId, row!, actor, { amount: '100.00', method: 'CASH', reference: 'R' });
    });
    const comparable = async (shipmentId: string) => {
      const rows = await written(actor, shipmentId);
      const c = rows.collections[0];
      return {
        collection: { merchantId: c.merchantId, workerId: c.workerId, currency: c.currency, amountMinor: c.amountMinor, goodsMinor: c.goodsMinor, method: c.method, reference: c.reference, notes: c.notes, recordedBy: c.recordedBy },
        ledger: rows.ledger.map((e) => ({ kind: e.kind, amountMinor: e.amountMinor, reason: e.reason, actorId: e.actorId, posting: e.postingKey.split(':')[0] })),
        history: rows.history.map((h) => ({ event: h.event, actorId: h.actorId, note: h.note })),
      };
    };
    expect(await comparable(viaHelper.id)).toEqual(await comparable(viaCollect.id));
    expect((await written(actor, viaHelper.id)).collections[0]).toMatchObject({ id, workerId });

    const pending = await merchant(actor, { activationStatus: 'PENDING' });
    const blocked = await parcel(actor, pending.id);
    const rule = vi.fn();
    await expect(
      prisma.db.transaction(async (tx) => {
        const row = await tx.orm.public.Shipment.where({ companyId: actor.orgId, id: blocked.id }).first();
        return recordCodCollection(store, tx, actor.orgId, row!, actor, { amount: '100.00', method: 'CASH' }, rule);
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(rule).not.toHaveBeenCalled();
  });
});

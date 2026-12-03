import { Temporal } from 'temporal-polyfill';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as tracking from '../src/common/tracking-number.js';
import { businessDate, businessDayStart } from '../src/common/business-time.js';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import {
  ParcelStore,
  instant,
  now,
} from '../src/modules/parcels/parcel-store.js';
import { MerchantPricingRepository } from '../src/modules/merchant-pricing/merchant-pricing.repository.js';
import { MerchantPricingService } from '../src/modules/merchant-pricing/merchant-pricing.service.js';
import { pricedFixture } from './pricing-fixture.js';
import { deletePricingVersionRows } from './pricing-version-cleanup.js';
import { ParcelLedger } from '../src/modules/parcels/parcel-ledger.js';
import { ParcelOperationsRepository } from '../src/modules/parcels/parcel-operations.repository.js';
import { ParcelFinanceRepository } from '../src/modules/parcels/parcel-finance.repository.js';
import { ParcelDashboardRepository } from '../src/modules/parcels/parcel-dashboard.repository.js';
import { PageDto, ParcelListDto, StatusCountsQueryDto } from '../src/modules/parcels/parcel.dto.js';
import { REACHABLE_STATUSES } from '../src/modules/parcels/parcel-stages.js';
import { money } from '../src/modules/parcels/parcel-domain.js';
import { DriversRepository } from '../src/modules/drivers/drivers.repository.js';
import { VehiclesRepository } from '../src/modules/vehicles/vehicles.repository.js';
import { LookupRepository } from '../src/modules/parcels/lookup.repository.js';
import { DriverIdentityRepository } from '../src/modules/drivers/driver-identity.repository.js';
import type { TokenPayload } from '../src/modules/auth/token/token.payload.js';
import {
  AuthPostgresTestGuard,
  readAuthPostgresIdentity,
} from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';

// Opt-in only: the existing setup rejects remote/shared/non-test databases.
describe('parcel operations on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  let prisma: PrismaService,
    store: ParcelStore,
    ops: ParcelOperationsRepository,
    finance: ParcelFinanceRepository,
    dashboard: ParcelDashboardRepository;
  let actor: TokenPayload,
    foreign: TokenPayload,
    driverId: string,
    foreignDriverId: string;
  const fixtureCompanies: string[] = [];
  it('OD-14 Operations assignment is tenant-scoped and rechecks persisted role in the write transaction', async () => {
    const vehicles = new VehiclesRepository(prisma);
    const ownVehicle = await prisma.db.orm.public.Vehicle.create({ companyId: actor.orgId!, type: 'CAR', plateNumber: key(), manufacturer: 'Toyota', model: 'Corolla' });
    const otherVehicle = await prisma.db.orm.public.Vehicle.create({ companyId: foreign.orgId!, type: 'CAR', plateNumber: key(), manufacturer: 'Toyota', model: 'Corolla' });
    await prisma.User.where({ id: actor.sub }).update({ role: 'OPERATIONS' });
    const operations: TokenPayload = { ...actor, role: 'OPERATIONS' };
    await expect(vehicles.assign(actor, driverId, { vehicleId: ownVehicle.id, expectedVehicleId: null })).rejects.toMatchObject({ status: 403 });
    await expect(vehicles.assign(operations, foreignDriverId, { vehicleId: ownVehicle.id, expectedVehicleId: null })).rejects.toMatchObject({ status: 404 });
    await expect(vehicles.assign(operations, driverId, { vehicleId: otherVehicle.id, expectedVehicleId: null })).rejects.toMatchObject({ status: 404 });
    await vehicles.assign(operations, driverId, { vehicleId: ownVehicle.id, expectedVehicleId: null });
    expect((await prisma.db.orm.public.Worker.where({ id: driverId }).first())?.vehicleId).toBe(ownVehicle.id);
    await vehicles.assign(operations, driverId, { vehicleId: null, expectedVehicleId: ownVehicle.id });
    expect((await prisma.db.orm.public.Worker.where({ id: driverId }).first())?.vehicleId).toBeNull();
    await prisma.User.where({ id: actor.sub }).update({ role: 'ACCOUNTANT' });
    await expect(vehicles.assign(operations, driverId, { vehicleId: ownVehicle.id, expectedVehicleId: null })).rejects.toMatchObject({ status: 403 });
  });
  const key = () => randomUUID();
  const str = (value: unknown) => {
    if (typeof value !== 'string')
      throw new Error('Expected string projection');
    return value;
  };
  async function identity() {
    const company = await prisma.Company.create({
      name: 'Isolated parcel integration fixture',
    });
    fixtureCompanies.push(company.id);
    const user = await prisma.User.create({
      companyId: company.id,
      fullName: 'Fixture operator',
      password: randomUUID(),
      email: `${randomUUID()}@example.invalid`,
      role: 'COMPANY_ADMIN',
      isActive: true,
      isEmailVerified: true,
    });
    return {
      sub: user.id,
      orgId: company.id,
      email: user.email ?? '',
      role: 'COMPANY_ADMIN' as const,
    };
  }
  const merchantInput = (payer: 'MERCHANT' | 'CUSTOMER' = 'MERCHANT') => ({
    name: 'Fixture business',
    contactName: 'Fixture contact',
    phone: '+000000000',
    pickupAddress: 'Fixture pickup',
    city: 'Fixture city',
    currency: 'ILS',
    deliveryFee: '15.00',
    returnFee: '5.00',
    serviceFee: '2.00',
    feePayer: payer,
    returnFeePolicy: 'ON_MERCHANT_HANDOFF',
  });
  /**
   * OD-13 fixture shortcut: staff-created merchants start PENDING. The real activation
   * (owner accepts invitation + agreement) is covered by merchant-access; suites that
   * exercise parcels and money mark the fixture merchant ACTIVE directly.
   */
  async function activated(merchantId: string, who = actor) {
    await prisma.db.orm.public.Merchant.where({
      id: merchantId,
      companyId: who.orgId,
    }).update({ activationStatus: 'ACTIVE', legacyActivation: true });
    return merchantId;
  }
  async function pendingMerchant(
    who = actor,
    payer: 'MERCHANT' | 'CUSTOMER' = 'MERCHANT',
  ) {
    return str((await ops.saveMerchant(who, merchantInput(payer))).merchant.id);
  }
  async function merchant(
    who = actor,
    payer: 'MERCHANT' | 'CUSTOMER' = 'MERCHANT',
  ) {
    return activated(await pendingMerchant(who, payer), who);
  }
  /**
   * Seeds a parcel exactly as the pre-D1 staff path stored it. Staff can no
   * longer create LEGACY parcels, so these fixtures double as the regression
   * that existing legacy snapshots still read, collect and settle correctly.
   */
  async function parcel(merchantId: string, who = actor, codAmount = '100.00') {
    const merchant = await prisma.db.orm.public.Merchant.where({
      id: merchantId,
      companyId: who.orgId,
    }).first();
    if (!merchant) throw new Error('Fixture merchant not found');
    const row = await prisma.Shipment.create({
      companyId: who.orgId,
      merchantId,
      requestedBy: who.sub,
      trackingNumber: `FL-${randomUUID().replaceAll('-', '').toUpperCase()}`,
      recipientName: 'Fixture recipient',
      recipientPhone: '+970591234560',
      city: 'Fixture city',
      destination: 'Fixture destination',
      description: 'Fixture goods',
      customerNotes: 'Call at the entrance',
      codMinor: money(codAmount, merchant.currency),
      deliveryFeeMinor: merchant.deliveryFeeMinor,
      returnFeeMinor: merchant.returnFeeMinor,
      returnFeePolicy: merchant.returnFeePolicy,
      serviceFeeMinor: merchant.serviceFeeMinor,
      currency: merchant.currency,
      feePayer: merchant.feePayer,
      responsibleActorId: who.sub,
      locationLabel: merchant.pickupAddress,
      locationSource: 'MERCHANT_ADDRESS',
      locationUpdatedAt: now(),
    });
    return row.id;
  }
  /** Zone + plan (15.00) for the merchant and a fresh staff quote for it. */
  async function priced(merchantId: string, amount = '100.00', who = actor) {
    const zone = { id: (await pricedFixture(prisma, who, merchantId, {
      zone: { name: 'Fixture zone', city: 'Fixture city', baseFee: '15.00' },
      plan: 'Fixture plan',
    })).zoneId };
    const { quote } = await ops.quote(who, {
      merchantId,
      zoneId: zone.id,
      finalCustomerAmount: amount,
    });
    return {
      merchantId,
      zoneId: zone.id,
      finalCustomerAmount: amount,
      pricingVersion: quote.pricingVersion,
      collectionMode: 'COD' as const,
      recipientName: 'Fixture recipient',
      recipientPhone: '+970591234560',
      destination: 'Fixture destination',
      description: 'Fixture goods',
      pieces: 1,
    };
  }
  const warehouses = new Map<string, string>();
  it('OD-27 creates immutable multi-piece identities and searches grouped, legacy and suffix references within the company', async () => {
    const merchantId = await merchant();
    const input = { ...(await priced(merchantId)), pieces: 3, recipientPhone: '059 123 4567' };
    const created = (await ops.saveParcel(actor, input)).parcel;
    const id = str(created.id), number = str(created.trackingNumber);
    expect(tracking.isTrackingNumber(number)).toBe(true);
    expect(number).toMatch(/^[1-9][0-9]{9}$/);
    await ops.saveParcel(actor, { ...input, revision: Number(created.revision) }, id);
    expect((await ops.details(actor, id)).parcel.trackingNumber).toBe(number);
    const suffix = number.slice(-4);
    const otherId = await parcel(await merchant(foreign), foreign);
    await prisma.Shipment.where({ id: otherId }).update({ trackingNumber: `FL-${'A'.repeat(28)}${suffix}` });
    for (const search of [number, `${number.slice(0,3)} ${number.slice(3,6)} ${number.slice(6)}`, suffix]) {
      const result = await ops.parcels(actor, Object.assign(new PageDto(), { search }));
      expect(result.items.map(row => row.id)).toContain(id);
      expect(result.items.map(row => row.id)).not.toContain(otherId);
    }
    const lookup = new LookupRepository(prisma);
    expect((await lookup.search(actor, { kind: 'parcels', search: input.recipientPhone })).items.map(row => row.id)).toContain(id);
    expect((await lookup.search(actor, { kind: 'parcels', tracking: 'true', search: suffix })).items.map(row => row.id)).toContain(id);
    expect((await lookup.search(actor, { kind: 'parcels', tracking: 'true', search: suffix })).items.map(row => row.id)).not.toContain(otherId);
    await expect(lookup.search(actor, { kind: 'parcels', tracking: 'true', search: '4827391056' })).rejects.toMatchObject({ status: 400 });
    const legacy = `FL-${randomUUID().replaceAll('-', '').toUpperCase()}`;
    await prisma.Shipment.where({ id }).update({ trackingNumber: legacy });
    const current = (await ops.details(actor, id)).parcel;
    await ops.saveParcel(actor, { ...input, revision: Number(current.revision) }, id);
    expect((await ops.details(actor, id)).parcel.trackingNumber).toBe(legacy);
    expect((await ops.parcels(actor, Object.assign(new PageDto(), { search: legacy }))).items.map(row => row.id)).toContain(id);
  });
  it('OD-27 retries a concurrent global collision across companies without duplicate creation events', async () => {
    const ownInput = await priced(await merchant());
    const otherInput = await priced(await merchant(foreign), '100.00', foreign);
    const a = tracking.generateTrackingNumber(() => 482739105), b = tracking.generateTrackingNumber(() => 582739105);
    let calls = 0;
    const spy = vi.spyOn(tracking, 'generateTrackingNumber').mockImplementation(() => ++calls <= 2 ? a : b);
    try {
      const results = await Promise.all([ops.saveParcel(actor, ownInput), ops.saveParcel(foreign, otherInput)]);
      expect(new Set(results.map(result => result.parcel.trackingNumber)).size).toBe(2);
      expect(calls).toBe(3);
      for (const result of results) expect(await prisma.db.orm.public.ShipmentHistory.where({ shipmentId: str(result.parcel.id), event: 'PARCEL_CREATED' }).all()).toHaveLength(1);
    } finally { spy.mockRestore(); }
  });
  it('lookup normalization, eligibility, limits and tenant boundaries', async () => {
    const lookup = new LookupRepository(prisma);
    const own = await merchant(), other = await merchant(foreign), pending = await pendingMerchant();
    for (const id of [own, other, pending])
      await prisma.db.orm.public.Merchant.where({ id }).update({ name: 'أَحْـمد', phone: '0595607282' });
    const result = await lookup.search(actor, { kind: 'merchants', search: 'احمد', activationStatus: 'ACTIVE' });
    expect(result.items.map(item => item.id)).toEqual([own]);
    expect((await lookup.search(actor, { kind: 'merchants', search: '0595607282' })).items.map(item => item.id)).toContain(pending);
    expect((await lookup.search(actor, { kind: 'merchants', selected: other })).selected).toBeNull();
    // Parcel form ?merchant= preselect: only a same-company ACTIVE merchant resolves.
    const preselect = (selected: string) => lookup.search(actor, { kind: 'merchants', activationStatus: 'ACTIVE', selected });
    expect((await preselect(own)).selected?.id).toBe(own);
    for (const id of [other, pending, randomUUID(), 'not-a-merchant']) expect((await preselect(id)).selected).toBeNull();
    for (let i = 0; i < 23; i++) await prisma.Worker.create({ companyId: actor.orgId, fullName: `فاطمة ${i}`, phone: `059000${i}` });
    expect((await lookup.search(actor, { kind: 'drivers' })).items).toHaveLength(10);
    expect((await lookup.search(actor, { kind: 'drivers', search: 'فاطمه' })).items).toHaveLength(20);
    await prisma.db.orm.public.Worker.where({ id: driverId }).update({ status: 'SUSPENDED' });
    expect((await lookup.search(actor, { kind: 'drivers', active: 'true', selected: driverId })).selected).toBeNull();
    expect((await lookup.search(actor, { kind: 'drivers', selected: foreignDriverId })).selected).toBeNull();
    const zone = await prisma.db.orm.public.DeliveryZone.create({ companyId: actor.orgId, name: 'مَدرسة', city: 'رَام الـله', baseFeeMinor: 100n });
    await prisma.db.orm.public.DeliveryZone.create({ companyId: foreign.orgId, name: 'مدرسة', city: 'رام الله', baseFeeMinor: 100n });
    expect((await lookup.search(actor, { kind: 'zones', search: 'مدرسه' })).items.map(item => item.id)).toEqual([zone.id]);
    expect((await lookup.search(actor, { kind: 'cities', search: 'رام الله' })).items.map(item => item.label)).toContain('رَام الـله');
    const pricing = new MerchantPricingRepository(store);
    await prisma.db.transaction(async tx => {
      expect((await pricing.zones(tx, actor.orgId, { page: 1, pageSize: 25, search: 'مدرسه' })).map(row => row.id)).toEqual([zone.id]);
    });
    expect((await lookup.search(actor, { kind: 'merchants', search: '%' })).items).toEqual([]);
    const vehicle = await prisma.Vehicle.create({ companyId: actor.orgId, type: 'CAR', manufacturer: 'مَحمد', model: 'واحد', plateNumber: 'LOOKUP-OWN' });
    const foreignVehicle = await prisma.Vehicle.create({ companyId: foreign.orgId, type: 'CAR', manufacturer: 'محمد', model: 'واحد', plateNumber: 'LOOKUP-FOREIGN' });
    expect((await lookup.search(actor, { kind: 'vehicles', search: 'محمد' })).items.map(item => item.id)).toEqual([vehicle.id]);
    expect((await lookup.search(actor, { kind: 'vehicles', selected: foreignVehicle.id })).selected).toBeNull();
    await prisma.db.orm.public.Worker.where({ id: driverId }).update({ vehicleId: vehicle.id });
    expect((await lookup.search(actor, { kind: 'vehicles', selected: vehicle.id })).selected).toBeNull();
    for (const role of ['COMPANY_ADMIN', 'OPERATIONS', 'ACCOUNTANT', 'WAREHOUSE'] as const)
      expect((await lookup.search({ ...actor, role }, { kind: 'merchants' })).companyId).toBe(actor.orgId);
    for (const role of ['DRIVER', 'MERCHANT', 'PLATFORM_ADMIN'] as const)
      await expect(lookup.search({ ...actor, role }, { kind: 'merchants' })).rejects.toMatchObject({ status: 403 });
    await expect(lookup.search({ ...actor, role: 'OPERATIONS' }, { kind: 'parcels', collectable: 'true' })).rejects.toMatchObject({ status: 403 });
  });
  it('collectable lookup excludes undelivered, already collected and foreign parcels', async () => {
    const lookup = new LookupRepository(prisma), merchantId = await merchant();
    const fresh = await parcel(merchantId), eligible = await delivered(merchantId);
    const other = await parcel(await merchant(foreign), foreign);
    const query = { kind: 'parcels', collectable: 'true' } as const;
    expect((await lookup.search(actor, { ...query, selected: fresh })).selected).toBeNull();
    expect((await lookup.search(actor, { ...query, selected: other })).selected).toBeNull();
    expect((await lookup.search(actor, { ...query, selected: eligible })).selected?.id).toBe(eligible);
    await finance.collect(actor, { parcelId: eligible, amount: '100.00', method: 'CASH', idempotencyKey: key() });
    expect((await lookup.search(actor, { ...query, selected: eligible })).selected).toBeNull();
  });
  for (const role of [
    'COMPANY_ADMIN',
    'OPERATIONS',
    'ACCOUNTANT',
    'WAREHOUSE',
  ] as const) {
    it(`BR-042/043 persisted ${role} allows reads and enforces operational/financial writes`, async () => {
      const merchantId = await merchant();
      const input = await priced(merchantId);
      const user = await prisma.User.create({
        companyId: actor.orgId,
        role,
        fullName: 'Role matrix fixture',
        email: `${key()}@example.invalid`,
        password: key(),
        isActive: true,
        isEmailVerified: true,
      });
      const by: TokenPayload = { ...actor, sub: user.id, role };
      const id = await parcel(merchantId);
      expect((await ops.details(by, id)).parcel.id).toBe(id);
      if (role === 'COMPANY_ADMIN' || role === 'OPERATIONS') {
        await expect(ops.saveParcel(by, input)).resolves.toBeDefined();
      } else
        await expect(ops.saveParcel(by, input)).rejects.toMatchObject({
          status: 403,
        });
      if (role === 'COMPANY_ADMIN' || role === 'ACCOUNTANT') {
        await expect(
          finance.collections(by, new PageDto()),
        ).resolves.toBeDefined();
      } else {
        await expect(
          finance.collections(by, new PageDto()),
        ).rejects.toMatchObject({ status: 403 });
        expect((await dashboard.dashboard(by)).money).toEqual([]);
        expect((await ops.merchant(by, merchantId)).balances).toEqual([]);
      }
      if (role === 'ACCOUNTANT') {
        await expect(
          ops.transition(by, id, {
            revision: await revision(id),
            status: 'RECEIVED_FROM_MERCHANT',
            warehouseId: await warehouseFor(actor),
          }),
        ).rejects.toMatchObject({ status: 403 });
      } else {
        await ops.transition(by, id, {
          revision: await revision(id),
          status: 'RECEIVED_FROM_MERCHANT',
          warehouseId: await warehouseFor(actor),
        });
      }
      const foreignId = await parcel(await merchant(foreign), foreign);
      await expect(ops.details(by, foreignId)).rejects.toMatchObject({
        status: 404,
      });
      if (role !== 'COMPANY_ADMIN')
        await expect(
          ops.saveMerchant(by, merchantInput()),
        ).rejects.toMatchObject({ status: 403 });
    });
  }
  async function warehouseFor(who: TokenPayload) {
    const known = warehouses.get(who.orgId);
    if (known) return known;
    const created = await prisma.Warehouse.create({
      companyId: who.orgId,
      name: 'Fixture hub',
      address: 'Fixture hub road',
    });
    warehouses.set(who.orgId, created.id);
    return created.id;
  }
  async function draftInput(merchantId: string, currency = 'ILS') {
    const response = await finance.preview(actor, { merchantId, currency });
    return {
      merchantId,
      currency,
      expectedPreviewHash: str(response.preview.previewHash),
      idempotencyKey: key(),
    };
  }
  async function revision(id: string, who = actor) {
    return Number((await ops.details(who, id)).parcel.revision);
  }
  async function transition(id: string, status: string, who = actor) {
    return ops.transition(who, id, {
      revision: await revision(id, who),
      status,
      ...(['RECEIVED_FROM_MERCHANT', 'AT_WAREHOUSE'].includes(status)
        ? { warehouseId: await warehouseFor(who) }
        : {}),
    });
  }
  async function dispatched(merchantId: string, codAmount = '100.00') {
    const id = await parcel(merchantId, actor, codAmount);
    await transition(id, 'RECEIVED_FROM_MERCHANT');
    await transition(id, 'AT_WAREHOUSE');
    await ops.assignment(actor, id, {
      revision: await revision(id),
      workerId: driverId,
    });
    await transition(id, 'OUT_FOR_DELIVERY');
    return id;
  }
  async function delivered(merchantId: string) {
    const id = await dispatched(merchantId);
    await ops.attempt(actor, id, {
      revision: await revision(id),
      outcome: 'DELIVERED',
    });
    return id;
  }
  async function collected(
    merchantId: string,
    payer: 'MERCHANT' | 'CUSTOMER' = 'MERCHANT',
  ) {
    const id = await delivered(merchantId);
    const response = await finance.collect(actor, {
      parcelId: id,
      amount: payer === 'MERCHANT' ? '100.00' : '117.00',
      method: 'CASH',
      notes: 'Fixture collection notes',
      idempotencyKey: key(),
    });
    return { id, collectionId: str(response.collection.id) };
  }
  async function remitted(merchantId: string) {
    const response = await collected(merchantId);
    await finance.remit(actor, response.collectionId, {
      amount: '100.00',
      method: 'CASH',
      idempotencyKey: key(),
    });
    return response;
  }
  beforeAll(async () => {
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    store = new ParcelStore(prisma);
    const ledger = new ParcelLedger(store);
    ops = new ParcelOperationsRepository(
      store,
      ledger,
      new MerchantPricingService(new MerchantPricingRepository(store)),
    );
    finance = new ParcelFinanceRepository(store, ledger);
    dashboard = new ParcelDashboardRepository(store);
  });
  beforeEach(async () => {
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    actor = await identity();
    foreign = await identity();
    driverId = (
      await prisma.Worker.create({
        companyId: actor.orgId,
        fullName: 'Fixture driver',
        phone: '+000000000',
      })
    ).id;
    foreignDriverId = (
      await prisma.Worker.create({
        companyId: foreign.orgId,
        fullName: 'Foreign fixture driver',
        phone: '+000000001',
      })
    ).id;
  });
  afterAll(async () => {
    await guard.teardown(
      async () => {
        await guard.verify(() => readAuthPostgresIdentity(prisma));
        for (const companyId of fixtureCompanies) {
          await prisma.db.orm.public.DriverAccessEvent.where({ companyId }).deleteAll();
          await prisma.db.orm.public.SettlementPayment.where({
            companyId,
          }).deleteAll();
          await prisma.db.orm.public.SettlementAllocation.where({
            companyId,
          }).deleteAll();
          await prisma.db.orm.public.MerchantSettlementLine.where({
            companyId,
          }).deleteAll();
          await prisma.db.orm.public.MerchantSettlement.where({
            companyId,
          }).deleteAll();
          await prisma.db.orm.public.MerchantLedgerEntry.where({
            companyId,
            kind: 'REVERSAL',
          }).deleteAll();
          await prisma.db.orm.public.MerchantLedgerEntry.where({
            companyId,
          }).deleteAll();
          await prisma.db.orm.public.CashRemittance.where({
            companyId,
          }).deleteAll();
          await prisma.db.orm.public.CodCollection.where({
            companyId,
          }).deleteAll();
          await prisma.db.orm.public.ParcelAttempt.where({
            companyId,
          }).deleteAll();
          await prisma.db.orm.public.ParcelReturn.where({
            companyId,
          }).deleteAll();
          await prisma.ShipmentHistory.where((h) =>
            h.shipment.some((s) => s.companyId.eq(companyId)),
          ).deleteAll();
          await prisma.Shipment.where({ companyId }).deleteAll();
          await prisma.db.orm.public.PickupRequest.where({ companyId }).deleteAll();
          // OD-50 journey fixtures insert owner invitations.
          await prisma.db.orm.public.MerchantInvitation.where({ companyId }).deleteAll();
          await deletePricingVersionRows(prisma, companyId);
          await prisma.db.orm.public.Merchant.where({ companyId }).deleteAll();
          await prisma.db.orm.public.PlanZoneTariff.where({
            companyId,
          }).deleteAll();
          await prisma.db.orm.public.MerchantPlan.where({
            companyId,
          }).deleteAll();
          await prisma.db.orm.public.DeliveryZone.where({
            companyId,
          }).deleteAll();
          await prisma.Warehouse.where({ companyId }).deleteAll();
          await prisma.db.orm.public.MonetaryRequest.where({
            companyId,
          }).deleteAll();
          await prisma.Worker.where({ companyId }).deleteAll();
          await prisma.User.where({ companyId }).deleteAll();
          await deleteCompanySubscriptionRows(prisma, { id: companyId });
          await prisma.Company.where({ id: companyId }).delete();
        }
      },
      async () => {
        await prisma?.db.close();
      },
    );
  });
  it('completes the full delivery, separate cash remittance, admin approval and actual payout with an auditable timeline', async () => {
    const merchantId = await merchant();
    const { id, collectionId } = await collected(merchantId);
    expect(
      (await finance.preview(actor, { merchantId, currency: 'ILS' })).preview
        .netPayable,
    ).toBe('-17.00');
    await expect(
      finance.draft(actor, await draftInput(merchantId)),
    ).rejects.toMatchObject({ status: 400 });
    await finance.remit(actor, collectionId, {
      amount: '100.00',
      method: 'CASH',
      reference: 'Company receipt',
      notes: 'Fixture remittance notes',
      idempotencyKey: key(),
    });
    expect(
      (await finance.preview(actor, { merchantId, currency: 'ILS' })).preview,
    ).toMatchObject({
      grossCollected: '100.00',
      deliveryFees: '17.00',
      netPayable: '83.00',
    });
    const draft = await finance.draft(actor, await draftInput(merchantId));
    const settlementId = str(draft.settlement.id);
    expect(draft.settlement.status).toBe('DRAFT');
    const finalized = await finance.finalize(actor, settlementId, {
      revision: 1,
      idempotencyKey: key(),
    });
    expect(finalized.settlement.status).toBe('FINALIZED');
    const paid = await finance.pay(actor, settlementId, {
      revision: 2,
      amount: '83.00',
      method: 'BANK_TRANSFER',
      reference: 'Actual fixture bank payment',
      paidAt: new Date().toISOString(),
      idempotencyKey: key(),
    });
    expect(paid.settlement).toMatchObject({
      status: 'PAID',
      netPayable: '83.00',
    });
    expect((await ops.merchant(actor, merchantId)).balances).toEqual([
      { currency: 'ILS', balance: '0.00', eligible: '0.00', paid: '83.00' },
    ]);
    const detail = await ops.details(actor, id);
    expect(detail.parcel.customerNotes).toBe('Call at the entrance');
    expect(detail.collection).toMatchObject({
      notes: 'Fixture collection notes',
      remittanceNotes: 'Fixture remittance notes',
    });
    expect(detail.parcel).toMatchObject({
      status: 'DELIVERED',
      attemptCount: 1,
      custody: 'CUSTOMER',
    });
    expect(detail.events.map((e) => e.event)).toContain('CASH_REMITTED');
    expect(paid.settlement.lines).toHaveLength(2);
    expect(paid.settlement.payments).toHaveLength(1);
  });
  it('credits only goods when customer pays company delivery and service charges', async () => {
    const merchantId = await merchant(actor, 'CUSTOMER');
    const { id, collectionId } = await collected(merchantId, 'CUSTOMER');
    expect((await ops.details(actor, id)).parcel.expectedCustomerTotal).toBe(
      '117.00',
    );
    await finance.remit(actor, collectionId, {
      amount: '117.00',
      method: 'CASH',
      idempotencyKey: key(),
    });
    expect(
      (await finance.preview(actor, { merchantId, currency: 'ILS' })).preview,
    ).toMatchObject({
      grossCollected: '100.00',
      deliveryFees: '0.00',
      netPayable: '100.00',
    });
  });
  it('delivers a zero-COD parcel without inventing a collection, remittance or goods credit', async () => {
    const merchantId = await merchant();
    const id = await dispatched(merchantId, '0.00');
    await ops.attempt(actor, id, {
      revision: await revision(id),
      outcome: 'DELIVERED',
    });
    const detail = await ops.details(actor, id);
    expect(detail.parcel).toMatchObject({
      status: 'DELIVERED',
      codAmount: '0.00',
      expectedCustomerTotal: '0.00',
      collectionRequired: false,
    });
    expect(detail.collection).toBeNull();
    const requestKey = key();
    await expect(
      finance.collect(actor, {
        parcelId: id,
        amount: '0.00',
        method: 'CASH',
        idempotencyKey: requestKey,
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(
      await store.orm.MonetaryRequest.where({
        companyId: actor.orgId,
        key: requestKey,
      }).first(),
    ).toBeNull();
    expect((await finance.collections(actor, new PageDto())).items).toEqual([]);
    expect(
      (await finance.statement(actor, merchantId, new PageDto())).items,
    ).toMatchObject([{ kind: 'DELIVERY_FEE', amount: '-17.00' }]);
    expect(
      (await dashboard.dashboard(actor, { merchantId })).money,
    ).toMatchObject([
      {
        expectedCod: '0.00',
        uncollectedCod: '0.00',
        collectedCod: '0.00',
        unremittedCash: '0.00',
      },
    ]);
    expect((await ops.parcels(actor, new PageDto())).items).toMatchObject([
      { id, collectionRequired: false },
    ]);
    await expect(ops.details(foreign, id)).rejects.toMatchObject({
      status: 404,
    });
  });
  it('requires collection of customer-paid charges even when the goods COD is zero', async () => {
    const merchantId = await merchant(actor, 'CUSTOMER');
    const id = await dispatched(merchantId, '0.00');
    await ops.attempt(actor, id, {
      revision: await revision(id),
      outcome: 'DELIVERED',
    });
    expect((await ops.details(actor, id)).parcel).toMatchObject({
      codAmount: '0.00',
      expectedCustomerTotal: '17.00',
      collectionRequired: true,
    });
    const response = await finance.collect(actor, {
      parcelId: id,
      amount: '17.00',
      method: 'CASH',
      idempotencyKey: key(),
    });
    expect(response.collection).toMatchObject({
      amount: '17.00',
      goodsAmount: '0.00',
    });
    expect(
      (await finance.statement(actor, merchantId, new PageDto())).items,
    ).toEqual([]);
  });
  it('rolls back delivery, custody, attempt and audit changes when the required fee posting fails', async () => {
    const merchantId = await merchant();
    const id = await dispatched(merchantId);
    // An owned fixture forces a real PostgreSQL posting-key collision after the
    // operational updates. No transaction or persistence layer is mocked.
    const blocker = await store.orm.MerchantLedgerEntry.create({
      companyId: actor.orgId,
      merchantId,
      shipmentId: id,
      currency: 'ILS',
      kind: 'DELIVERY_FEE',
      amountMinor: -1700n,
      reason: 'Isolated collision fixture',
      actorId: actor.sub,
      postingKey: `DELIVERY_FEE:${id}`,
    });
    const before = await ops.details(actor, id);
    const balances = (await ops.merchant(actor, merchantId)).balances;
    await expect(
      ops.attempt(actor, id, {
        revision: Number(before.parcel.revision),
        outcome: 'DELIVERED',
      }),
    ).rejects.toMatchObject({ status: 409 });
    const after = await ops.details(actor, id);
    expect(after.parcel).toEqual(before.parcel);
    expect(after.attempts).toEqual(before.attempts);
    expect(after.events).toEqual(before.events);
    expect((await ops.merchant(actor, merchantId)).balances).toEqual(balances);
    await store.orm.MerchantLedgerEntry.where({
      companyId: actor.orgId,
      id: blocker.id,
    }).delete();
    await ops.attempt(actor, id, {
      revision: Number(before.parcel.revision),
      outcome: 'DELIVERED',
    });
    expect((await ops.details(actor, id)).parcel.status).toBe('DELIVERED');
    expect(
      (await finance.statement(actor, merchantId, new PageDto())).items,
    ).toHaveLength(1);
  });
  it('rolls back a collection and leaves its retry key usable when goods posting fails', async () => {
    const merchantId = await merchant();
    const id = await delivered(merchantId);
    const blocker = await store.orm.MerchantLedgerEntry.create({
      companyId: actor.orgId,
      merchantId,
      shipmentId: id,
      currency: 'ILS',
      kind: 'ADJUSTMENT',
      amountMinor: 1n,
      reason: 'Isolated collision fixture',
      actorId: actor.sub,
      postingKey: `GOODS:${id}`,
    });
    const input = {
      parcelId: id,
      amount: '100.00',
      method: 'CASH',
      idempotencyKey: key(),
    };
    const before = await ops.details(actor, id);
    const balances = (await ops.merchant(actor, merchantId)).balances;
    await expect(finance.collect(actor, input)).rejects.toMatchObject({
      status: 409,
    });
    expect(await ops.details(actor, id)).toEqual(before);
    expect((await ops.merchant(actor, merchantId)).balances).toEqual(balances);
    expect(
      await store.orm.CodCollection.where({
        companyId: actor.orgId,
        shipmentId: id,
      }).first(),
    ).toBeNull();
    expect(
      await store.orm.MonetaryRequest.where({
        companyId: actor.orgId,
        key: input.idempotencyKey,
      }).first(),
    ).toBeNull();
    await store.orm.MerchantLedgerEntry.where({
      companyId: actor.orgId,
      id: blocker.id,
    }).delete();
    const result = await finance.collect(actor, input);
    expect(await finance.collect(actor, input)).toEqual(result);
    expect(
      (await finance.collections(actor, new PageDto())).items,
    ).toHaveLength(1);
    expect(
      (await finance.statement(actor, merchantId, new PageDto())).items,
    ).toHaveLength(2);
  });
  it('records structured failure, return custody, and exactly one merchant handoff fee without collection credit', async () => {
    const merchantId = await merchant();
    const id = await dispatched(merchantId);
    await ops.attempt(actor, id, {
      revision: await revision(id),
      outcome: 'FAILED',
      reason: 'Recipient refused',
    });
    await ops.startReturn(actor, {
      parcelId: id,
      revision: await revision(id),
      reason: 'CUSTOMER_REFUSED',
    });
    const returned = await ops.returns(actor, new PageDto());
    const returnId = returned.items[0].id;
    await ops.returnTransition(actor, returnId, {
      revision: await revision(id),
      status: 'RETURNED_TO_WAREHOUSE',
    });
    await ops.returnTransition(actor, returnId, {
      revision: await revision(id),
      status: 'RETURNED_TO_MERCHANT',
    });
    await expect(transition(id, 'DELIVERED')).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      ops.returnTransition(actor, returnId, {
        revision: await revision(id),
        status: 'RETURNED_TO_MERCHANT',
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      (await finance.statement(actor, merchantId, new PageDto())).items,
    ).toMatchObject([{ kind: 'RETURN_FEE', amount: '-5.00' }]);
    expect((await ops.details(actor, id)).parcel).toMatchObject({
      custody: 'MERCHANT',
      status: 'RETURNED_TO_MERCHANT',
      attemptCount: 1,
    });
  });
  it('preserves fee snapshots when merchant terms change and supports a no-return-fee agreement', async () => {
    const merchantId = await merchant();
    const id = await parcel(merchantId);
    await ops.saveMerchant(
      actor,
      {
        ...merchantInput(),
        deliveryFee: '99.00',
        returnFeePolicy: 'NONE',
        revision: 1,
      },
      merchantId,
    );
    expect((await ops.details(actor, id)).parcel.deliveryFee).toBe('15.00');
    const returned = await dispatched(merchantId);
    await ops.startReturn(actor, {
      parcelId: returned,
      revision: await revision(returned),
      reason: 'MERCHANT_REQUESTED',
    });
    const returnRecord = (await ops.details(actor, returned)).returnRecord;
    if (!returnRecord) throw new Error('Missing return');
    await ops.returnTransition(actor, returnRecord.id, {
      revision: await revision(returned),
      status: 'RETURNED_TO_WAREHOUSE',
    });
    await ops.returnTransition(actor, returnRecord.id, {
      revision: await revision(returned),
      status: 'RETURNED_TO_MERCHANT',
    });
    expect(
      (await finance.statement(actor, merchantId, new PageDto())).items,
    ).toEqual([]);
  });
  it('rejects cross-company merchants, parcels, drivers, returns, settlements and scopes aggregates', async () => {
    const merchantId = await merchant(foreign);
    const foreignParcel = await parcel(merchantId, foreign);
    await expect(ops.merchant(actor, merchantId)).rejects.toMatchObject({
      status: 404,
    });
    await expect(ops.details(actor, foreignParcel)).rejects.toMatchObject({
      status: 404,
    });
    const ownMerchant = await merchant();
    await expect(
      ops.saveParcel(actor, {
        ...(await priced(ownMerchant)),
        merchantId,
      }),
    ).rejects.toMatchObject({ status: 404 });
    const own = await parcel(ownMerchant);
    await transition(own, 'RECEIVED_FROM_MERCHANT');
    await transition(own, 'AT_WAREHOUSE');
    await expect(
      ops.assignment(actor, own, {
        revision: await revision(own),
        workerId: foreignDriverId,
      }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      ops.returnTransition(actor, randomUUID(), {
        revision: 1,
        status: 'RETURNED_TO_WAREHOUSE',
      }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(finance.settlement(actor, randomUUID())).rejects.toMatchObject(
      { status: 404 },
    );
    expect(
      (await ops.parcels(actor, new PageDto())).items.map((p) => p.id),
    ).toEqual([own]);
    expect((await dashboard.dashboard(actor)).counts.total).toBe(1);
  });
  it('rejects assignment to a driver suspended through the driver records API until reactivated', async () => {
    const drivers = new DriversRepository(prisma);
    const own = await parcel(await merchant());
    await transition(own, 'RECEIVED_FROM_MERCHANT');
    await transition(own, 'AT_WAREHOUSE');
    await drivers.setSuspended(actor, driverId, true, 'Documented operational review');
    const before = await revision(own);
    await expect(
      ops.assignment(actor, own, { revision: before, workerId: driverId }),
    ).rejects.toMatchObject({ status: 404 });
    const unchanged = (await ops.details(actor, own)).parcel;
    expect(unchanged).toMatchObject({ status: 'AT_WAREHOUSE' });
    expect(Number(unchanged.revision)).toBe(before);
    await drivers.setSuspended(actor, driverId, false);
    await ops.assignment(actor, own, {
      revision: await revision(own),
      workerId: driverId,
    });
    expect((await ops.details(actor, own)).parcel).toMatchObject({
      status: 'ASSIGNED',
    });
  });
  it('BR-117/118 offboarding blocks new assignment without changing existing custody, COD or history', async () => {
    const identity = new DriverIdentityRepository(prisma);
    const merchantId = await merchant();
    const { id: existing, collectionId } = await collected(merchantId);
    const beforeParcel = await prisma.Shipment.where({ id: existing }).first();
    const beforeCollection = await prisma.db.orm.public.CodCollection.where({ id: collectionId }).first();
    const beforeHistory = await prisma.ShipmentHistory.where({ shipmentId: existing }).all();
    const next = await parcel(merchantId);
    await transition(next, 'RECEIVED_FROM_MERCHANT'); await transition(next, 'AT_WAREHOUSE');
    const result = await Promise.allSettled([
      identity.offboard(actor, driverId, false),
      ops.assignment(actor, next, { revision: await revision(next), workerId: driverId }),
    ]);
    expect(result[0].status).toBe('fulfilled');
    // An assignment serialized before offboarding remains an existing obligation.
    // Every subsequent new task is rejected, regardless of which writer won.
    const later = await parcel(merchantId);
    await transition(later, 'RECEIVED_FROM_MERCHANT'); await transition(later, 'AT_WAREHOUSE');
    await expect(ops.assignment(actor, later, { revision: await revision(later), workerId: driverId })).rejects.toMatchObject({ status: 404 });
    expect(await prisma.Shipment.where({ id: existing }).first()).toEqual(beforeParcel);
    expect(await prisma.db.orm.public.CodCollection.where({ id: collectionId }).first()).toEqual(beforeCollection);
    expect(await prisma.ShipmentHistory.where({ shipmentId: existing }).all()).toEqual(beforeHistory);
  });

  it('enforces accountant permissions and persisted user role changes', async () => {
    const merchantId = await merchant();
    const id = await parcel(merchantId);
    const accountant = await prisma.User.create({
      companyId: actor.orgId,
      fullName: 'Fixture accountant',
      password: randomUUID(),
      email: `${randomUUID()}@example.invalid`,
      role: 'ACCOUNTANT',
      isActive: true,
      isEmailVerified: true,
    });
    const staff = { ...actor, sub: accountant.id, role: 'ACCOUNTANT' as const };
    expect((await ops.parcels(staff, new PageDto())).items).toHaveLength(1);
    expect((await ops.drivers(staff, new PageDto())).items).toHaveLength(1);
    await expect(
      ops.saveMerchant(staff, merchantInput()),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      ops.transition(staff, id, {
        revision: 1,
        status: 'RECEIVED_FROM_MERCHANT',
      }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      finance.finalize(staff, randomUUID(), {
        revision: 1,
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject({ status: 403 });
    await prisma.User.where({ id: actor.sub }).update({ role: 'MERCHANT' });
    await expect(
      ops.saveMerchant(actor, merchantInput()),
    ).rejects.toMatchObject({ status: 403 });
  });
  it('retries monetary actions exactly once and rejects payload changes and duplicate collection keys', async () => {
    const merchantId = await merchant();
    const id = await delivered(merchantId);
    const request = {
      parcelId: id,
      amount: '100.00',
      method: 'CASH',
      idempotencyKey: key(),
    };
    const results = await Promise.all([
      finance.collect(actor, request),
      finance.collect(actor, request),
    ]);
    expect(results[0].collection.id).toBe(results[1].collection.id);
    await expect(
      finance.collect(actor, { ...request, amount: '99.00' }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      finance.collect(actor, { ...request, idempotencyKey: key() }),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      await prisma.db.orm.public.CodCollection.where({
        companyId: actor.orgId,
      }).all(),
    ).toHaveLength(1);
  });
  it('rejects partial collection, remittance and payment; calculation alone never marks paid', async () => {
    const merchantId = await merchant();
    const id = await delivered(merchantId);
    await expect(
      finance.collect(actor, {
        parcelId: id,
        amount: '99.00',
        method: 'CASH',
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject({ status: 400 });
    const collection = await finance.collect(actor, {
      parcelId: id,
      amount: '100.00',
      method: 'CASH',
      idempotencyKey: key(),
    });
    const collectionId = str(collection.collection.id);
    await expect(
      finance.remit(actor, collectionId, {
        amount: '50.00',
        method: 'CASH',
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject({ status: 400 });
    await finance.remit(actor, collectionId, {
      amount: '100.00',
      method: 'CASH',
      idempotencyKey: key(),
    });
    const draft = await finance.draft(actor, await draftInput(merchantId));
    const settlementId = str(draft.settlement.id);
    await finance.finalize(actor, settlementId, {
      revision: 1,
      idempotencyKey: key(),
    });
    await expect(
      finance.pay(actor, settlementId, {
        revision: 2,
        amount: '40.00',
        method: 'CASH',
        reference: 'Partial rejected',
        paidAt: new Date().toISOString(),
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(
      (await finance.settlement(actor, settlementId)).settlement.status,
    ).toBe('FINALIZED');
  });
  it('serializes competing drafts and stale parcel transitions', async () => {
    const merchantId = await merchant();
    await remitted(merchantId);
    const drafts = await Promise.allSettled([
      finance.draft(actor, await draftInput(merchantId)),
      finance.draft(actor, await draftInput(merchantId)),
    ]);
    expect(drafts.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const allocations = await prisma.db.orm.public.SettlementAllocation.where({
      companyId: actor.orgId,
    }).all();
    expect(new Set(allocations.map((a) => a.ledgerEntryId)).size).toBe(
      allocations.length,
    );
    const id = await parcel(merchantId);
    const transitions = await Promise.allSettled([
      ops.transition(actor, id, {
        revision: 1,
        status: 'RECEIVED_FROM_MERCHANT',
        warehouseId: await warehouseFor(actor),
      }),
      ops.transition(actor, id, { revision: 1, status: 'CANCELLED' }),
    ]);
    expect(transitions.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });
  it('retains cancelled draft audit lines, releases reservations, and prevents finalized cancellation', async () => {
    const merchantId = await merchant();
    await remitted(merchantId);
    const first = await finance.draft(actor, await draftInput(merchantId));
    const id = str(first.settlement.id);
    const cancelled = await finance.cancel(actor, id, {
      revision: 1,
      reason: 'Fixture cancellation',
      idempotencyKey: key(),
    });
    expect(cancelled.settlement.lines).toEqual(first.settlement.lines);
    expect(cancelled.settlement.status).toBe('CANCELLED');
    expect(
      await prisma.db.orm.public.SettlementAllocation.where({
        companyId: actor.orgId,
        settlementId: id,
      }).all(),
    ).toEqual([]);
    expect(
      await prisma.db.orm.public.MerchantSettlementLine.where({
        companyId: actor.orgId,
        settlementId: id,
      }).all(),
    ).toHaveLength(first.settlement.lines.length);
    const second = await finance.draft(actor, await draftInput(merchantId));
    const secondId = str(second.settlement.id);
    const request = { revision: 1, idempotencyKey: key() };
    const finalized = await Promise.all([
      finance.finalize(actor, secondId, request),
      finance.finalize(actor, secondId, request),
    ]);
    expect(finalized[0].settlement.status).toBe('FINALIZED');
    await expect(
      finance.cancel(actor, secondId, {
        revision: 2,
        reason: 'Invalid cancellation',
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject({ status: 409 });
  });
  it('reverses only an eligible manual adjustment and keeps signed original history', async () => {
    const merchantId = await merchant();
    const entry = await finance.adjustment(actor, {
      merchantId,
      currency: 'ILS',
      amount: '20.00',
      reason: 'Approved fixture credit',
      idempotencyKey: key(),
    });
    const id = str(entry.entry.id);
    const reversal = await finance.reversal(actor, id, {
      reason: 'Correct fixture credit',
      idempotencyKey: key(),
    });
    expect(reversal.entry).toMatchObject({
      originalId: id,
      kind: 'REVERSAL',
      amount: '-20.00',
    });
    await expect(
      finance.reversal(actor, id, {
        reason: 'Duplicate reversal',
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject({ status: 409 });
    const allocated = await finance.adjustment(actor, {
      merchantId,
      currency: 'ILS',
      amount: '10.00',
      reason: 'Approved second credit',
      idempotencyKey: key(),
    });
    await finance.draft(actor, await draftInput(merchantId));
    await expect(
      finance.reversal(actor, str(allocated.entry.id), {
        reason: 'Allocated adjustment',
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject({ status: 409 });
  });
  it('refuses stale preview confirmation and includes older debts before allowing payout', async () => {
    const merchantId = await merchant();
    await finance.adjustment(actor, {
      merchantId,
      currency: 'ILS',
      amount: '20.00',
      reason: 'Approved current credit',
      idempotencyKey: key(),
    });
    const request = await draftInput(merchantId);
    await finance.adjustment(actor, {
      merchantId,
      currency: 'ILS',
      amount: '-1.00',
      reason: 'Approved later debit',
      idempotencyKey: key(),
    });
    await expect(finance.draft(actor, request)).rejects.toMatchObject({
      status: 409,
    });
    await prisma.db.orm.public.MerchantLedgerEntry.create({
      companyId: actor.orgId,
      merchantId,
      currency: 'ILS',
      kind: 'ADJUSTMENT',
      amountMinor: -500n,
      reason: 'Older approved debt fixture',
      actorId: actor.sub,
      postingKey: key(),
      createdAt: instant('2025-01-01'),
    });
    const input = {
      merchantId,
      currency: 'ILS',
      from: new Date().toISOString().slice(0, 10),
    };
    const preview = await finance.preview(actor, input);
    await expect(
      finance.draft(actor, {
        ...input,
        expectedPreviewHash: str(preview.preview.previewHash),
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject({ status: 400 });
  });
  it('settles JOD three-digit amounts exactly in a JOD company and rejects any other currency (OD-02)', async () => {
    await prisma.Company.where({ id: actor.orgId }).update({ currency: 'JOD' });
    const merchantId = await activated(
      str(
        (
          await ops.saveMerchant(actor, {
            ...merchantInput(),
            currency: 'JOD',
            deliveryFee: '1.111',
            returnFee: '0.222',
            serviceFee: '0.000',
          })
        ).merchant.id,
      ),
    );
    const id = await delivered(merchantId);
    const response = await finance.collect(actor, {
      parcelId: id,
      amount: '100.000',
      method: 'CASH',
      idempotencyKey: key(),
    });
    await finance.remit(actor, str(response.collection.id), {
      amount: '100.000',
      method: 'CASH',
      idempotencyKey: key(),
    });
    expect(
      (await finance.preview(actor, { merchantId, currency: 'JOD' })).preview
        .netPayable,
    ).toBe('98.889');
    expect(
      (await finance.preview(actor, { merchantId })).preview.netPayable,
    ).toBe('98.889');
    await expect(
      finance.preview(actor, { merchantId, currency: 'USD' }),
    ).rejects.toMatchObject({ status: 400 });
    const draft = await finance.draft(
      actor,
      await draftInput(merchantId, 'JOD'),
    );
    expect(draft.settlement.netPayable).toBe('98.889');
  });
  it('OD-02/BR-066: merchant terms, adjustments and settlements use only the company currency', async () => {
    await expect(
      ops.saveMerchant(actor, { ...merchantInput(), currency: 'USD' }),
    ).rejects.toMatchObject({
      status: 400,
      message: 'Currency must be the company currency (ILS)',
    });
    const { currency: _omitted, ...withoutCurrency } = merchantInput();
    const created = (await ops.saveMerchant(actor, withoutCurrency)).merchant;
    expect(created.currency).toBe('ILS');
    const merchantId = await activated(str(created.id));
    await expect(
      ops.saveMerchant(
        actor,
        {
          ...merchantInput(),
          currency: 'JOD',
          revision: Number(created.revision),
        },
        merchantId,
      ),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      finance.adjustment(actor, {
        merchantId,
        currency: 'EUR',
        amount: '1.00',
        reason: 'Fixture adjustment',
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject({ status: 400 });
    const adjustment = await finance.adjustment(actor, {
      merchantId,
      amount: '1.00',
      reason: 'Fixture adjustment',
      idempotencyKey: key(),
    });
    expect(adjustment.entry.currency).toBe('ILS');
    await expect(
      finance.preview(actor, { merchantId, currency: 'JOD' }),
    ).rejects.toMatchObject({ status: 400 });
    expect(
      (await finance.preview(actor, { merchantId })).preview.currency,
    ).toBe('ILS');
  });
  it('OD-02/BR-066: each tenant keeps its own currency; one company never selects another tenant currency', async () => {
    await prisma.Company.where({ id: foreign.orgId }).update({
      currency: 'USD',
    });
    const { currency: _omitted, ...withoutCurrency } = merchantInput();
    expect(
      (await ops.saveMerchant(foreign, withoutCurrency)).merchant.currency,
    ).toBe('USD');
    expect(
      (await ops.saveMerchant(actor, withoutCurrency)).merchant.currency,
    ).toBe('ILS');
    await expect(
      ops.saveMerchant(actor, { ...merchantInput(), currency: 'USD' }),
    ).rejects.toMatchObject({ status: 400 });
    const foreignMerchant = await activated(
      str((await ops.saveMerchant(foreign, withoutCurrency)).merchant.id),
      foreign,
    );
    await expect(
      finance.preview(actor, { merchantId: foreignMerchant, currency: 'USD' }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      finance.preview(actor, { merchantId: foreignMerchant }),
    ).rejects.toMatchObject({ status: 404 });
  });
  /** Fixture shortcut back to PENDING, to prove every money path rechecks activation. */
  async function demoted(merchantId: string) {
    await prisma.db.orm.public.Merchant.where({ id: merchantId, companyId: actor.orgId }).update({
      activationStatus: 'PENDING',
      legacyActivation: false,
    });
  }
  it('OD-13: adjustments, reversals, settlement finalize and pay are rejected for a PENDING merchant', async () => {
    const merchantId = await merchant();
    const { collectionId } = await collected(merchantId);
    await finance.remit(actor, collectionId, {
      amount: '100.00',
      method: 'CASH',
      reference: 'Company receipt',
      idempotencyKey: key(),
    });
    const adjustment = await finance.adjustment(actor, {
      merchantId,
      amount: '3.00',
      reason: 'Fixture adjustment',
      idempotencyKey: key(),
    });
    const draft = await finance.draft(actor, await draftInput(merchantId));
    const settlementId = str(draft.settlement.id);
    const ledger = async () =>
      (await prisma.db.orm.public.MerchantLedgerEntry.where({ companyId: actor.orgId, merchantId }).all()).length;
    const before = await ledger();
    await demoted(merchantId);
    const pending = { status: 409 };
    await expect(
      finance.adjustment(actor, { merchantId, amount: '1.00', reason: 'Blocked adjustment', idempotencyKey: key() }),
    ).rejects.toMatchObject(pending);
    await expect(
      finance.reversal(actor, str(adjustment.entry.id), { reason: 'Blocked reversal', idempotencyKey: key() }),
    ).rejects.toMatchObject(pending);
    await expect(
      finance.finalize(actor, settlementId, { revision: 1, idempotencyKey: key() }),
    ).rejects.toMatchObject(pending);
    expect(await ledger()).toBe(before);
    // Once ACTIVE again the same draft finalizes; payment is rechecked separately.
    await activated(merchantId);
    await finance.finalize(actor, settlementId, { revision: 1, idempotencyKey: key() });
    await demoted(merchantId);
    await expect(
      finance.pay(actor, settlementId, {
        revision: 2,
        amount: '80.00',
        method: 'BANK_TRANSFER',
        reference: 'Blocked payout',
        paidAt: new Date().toISOString(),
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject(pending);
    expect(
      (await prisma.db.orm.public.MerchantSettlement.where({ id: settlementId }).first())?.status,
    ).toBe('FINALIZED');
  });
  it('OD-50: merchant details carry the derived journey only for a persisted company administrator', async () => {
    const merchantId = await pendingMerchant();
    const journey = async (who = actor) => (await ops.merchant(who, merchantId)).journey;
    expect(await journey()).toEqual({
      steps: [
        { step: 'ADDED', state: 'done' },
        { step: 'INVITATION', state: 'current' },
        { step: 'ACTIVE', state: 'upcoming' },
        { step: 'FIRST_PARCEL', state: 'upcoming' },
      ],
      invitation: { state: 'NONE', invitationId: null },
      nextAction: 'INVITE',
    });
    const invite = (over: Record<string, unknown> = {}) =>
      prisma.db.orm.public.MerchantInvitation.create({
        companyId: actor.orgId!,
        merchantId,
        email: `${key()}@example.invalid`,
        role: 'OWNER',
        permissions: [],
        tokenHash: key().replaceAll('-', '').padEnd(64, '0'),
        issuedById: actor.sub,
        expiresAt: Temporal.Now.instant().add({ hours: 48 }),
        ...over,
      });
    const expired = await invite({ expiresAt: Temporal.Now.instant().subtract({ minutes: 1 }) });
    expect((await journey())?.invitation).toEqual({ state: 'EXPIRED', invitationId: expired.id });
    expect((await journey())?.nextAction).toBe('RESEND');
    const open = await invite();
    expect(await journey()).toMatchObject({
      invitation: { state: 'PENDING', invitationId: open.id },
      nextAction: 'RESEND',
    });
    // Employee invitations never stand in for the owner invitation.
    await invite({ role: 'EMPLOYEE', expiresAt: Temporal.Now.instant().add({ hours: 1 }) });
    expect((await journey())?.invitation.invitationId).toBe(open.id);
    // A foreign company's invitation for its own merchant never leaks into this one.
    const foreignMerchant = await pendingMerchant(foreign);
    await prisma.db.orm.public.MerchantInvitation.create({
      companyId: foreign.orgId!,
      merchantId: foreignMerchant,
      email: `${key()}@example.invalid`,
      role: 'OWNER',
      permissions: [],
      tokenHash: key().replaceAll('-', '').padEnd(64, '1'),
      issuedById: foreign.sub,
      expiresAt: Temporal.Now.instant().add({ hours: 48 }),
    });
    await expect(ops.merchant(actor, foreignMerchant)).rejects.toMatchObject({ status: 404 });
    // The parcel step counts this merchant's parcels only.
    await activated(merchantId);
    expect(await journey()).toMatchObject({
      invitation: { state: 'NOT_REQUIRED' },
      nextAction: 'CREATE_PARCEL',
    });
    await parcel(merchantId);
    await parcel(await merchant());
    const detail = await ops.merchant(actor, merchantId);
    expect(detail.statistics.total).toBe(1);
    expect(detail.journey?.steps.at(-1)).toEqual({ step: 'FIRST_PARCEL', state: 'done' });
    expect(detail.journey?.nextAction).toBe('VIEW_PARCELS');
    for (const role of ['OPERATIONS', 'ACCOUNTANT', 'WAREHOUSE'] as const) {
      await prisma.User.where({ id: actor.sub }).update({ role });
      try {
        const other = await ops.merchant({ ...actor, role }, merchantId);
        expect(other).not.toHaveProperty('journey');
      } finally {
        await prisma.User.where({ id: actor.sub }).update({ role: 'COMPANY_ADMIN' });
      }
    }
  });
  it('OD-13/BR-093: no parcels, COD or settlements for a PENDING merchant', async () => {
    const merchantId = await pendingMerchant();
    expect((await ops.merchant(actor, merchantId)).merchant).toMatchObject({
      activationStatus: 'PENDING',
      legacyActivation: false,
    });
    const pending = { status: 409 };
    // Phase 4: a PENDING merchant has no pricing in force, so no quote exists to submit;
    // the save is refused for the merchant state before any pricing is attempted.
    const unpricedZone = (await new MerchantPricingService(new MerchantPricingRepository(store)).saveZone(actor, { name: 'Pending zone', city: 'Pending city', baseFee: '15.00', currency: 'ILS' })).zone;
    await expect(
      ops.saveParcel(actor, {
        merchantId, zoneId: unpricedZone.id, finalCustomerAmount: '100.00', pricingVersion: '0'.repeat(64), collectionMode: 'COD',
        recipientName: 'Fixture recipient', recipientPhone: '+970591234560', destination: 'Fixture destination', description: 'Fixture goods', pieces: 1,
      }),
    ).rejects.toMatchObject(pending);
    // A delivered parcel stored before OD-13 still cannot be collected or settled.
    const id = await parcel(merchantId);
    await prisma.Shipment.where({ id }).update({ status: 'DELIVERED' });
    await expect(
      finance.collect(actor, {
        parcelId: id,
        amount: '100.00',
        method: 'CASH',
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject(pending);
    await expect(finance.preview(actor, { merchantId })).rejects.toMatchObject(
      pending,
    );
    await expect(
      finance.draft(actor, {
        merchantId,
        expectedPreviewHash: 'a'.repeat(64),
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject(pending);
    expect(
      await prisma.db.orm.public.CodCollection.where({
        shipmentId: id,
      }).first(),
    ).toBeNull();
    const listed = async (activationStatus: 'PENDING' | 'ACTIVE') =>
      (
        await ops.merchants(
          actor,
          Object.assign(new PageDto(), { pageSize: 100, activationStatus }),
        )
      ).items.map((row) => row.id);
    expect(await listed('PENDING')).toContain(merchantId);
    expect(await listed('ACTIVE')).not.toContain(merchantId);
    // Once ACTIVE the same merchant operates normally.
    await activated(merchantId);
    expect(await listed('ACTIVE')).toContain(merchantId);
    expect(
      (await ops.saveParcel(actor, await priced(merchantId))).parcel,
    ).toMatchObject({
      merchantId,
    });
  });
  it('OD-13: a foreign company cannot use or see another tenant\u2019s merchant, active or not', async () => {
    const merchantId = await merchant();
    await expect(
      ops.saveParcel(foreign, await priced(merchantId)),
    ).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      finance.preview(foreign, { merchantId }),
    ).rejects.toMatchObject({
      status: 404,
    });
  });
  it('prevents concurrent delivery from duplicating fee postings', async () => {
    const merchantId = await merchant(),
      id = await dispatched(merchantId),
      expected = await revision(id);
    const results = await Promise.allSettled([
      ops.transition(actor, id, { revision: expected, status: 'DELIVERED' }),
      ops.transition(actor, id, { revision: expected, status: 'DELIVERED' }),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect((await ops.details(actor, id)).parcel.attemptCount).toBe(1);
    expect(
      await prisma.db.orm.public.ParcelAttempt.where({
        companyId: actor.orgId,
        shipmentId: id,
      }).all(),
    ).toHaveLength(1);
    expect(
      await prisma.db.orm.public.MerchantLedgerEntry.where({
        companyId: actor.orgId,
        shipmentId: id,
        kind: 'DELIVERY_FEE',
      }).all(),
    ).toHaveLength(1);
  });
  it('enforces database tenant FKs and signed posting constraints beyond application checks', async () => {
    const merchantId = await merchant(),
      id = await parcel(merchantId);
    await expect(
      prisma.Shipment.where({ companyId: actor.orgId, id }).update({
        workerId: foreignDriverId,
      }),
    ).rejects.toBeDefined();
    const warehouse = await prisma.Warehouse.create({
      companyId: foreign.orgId,
      name: 'Foreign fixture warehouse',
      address: 'Fixture address',
    });
    await expect(
      prisma.Shipment.where({ companyId: actor.orgId, id }).update({
        warehouseId: warehouse.id,
      }),
    ).rejects.toBeDefined();
    await expect(
      prisma.db.orm.public.MerchantLedgerEntry.create({
        companyId: actor.orgId,
        merchantId,
        currency: 'ILS',
        kind: 'DELIVERY_FEE',
        amountMinor: 100n,
        shipmentId: id,
        reason: 'Invalid positive fee fixture',
        actorId: actor.sub,
        postingKey: key(),
      }),
    ).rejects.toBeDefined();
    await prisma.Warehouse.where({
      id: warehouse.id,
      companyId: foreign.orgId,
    }).delete();
  });
  it('filters dashboard counts and money by the same merchant and shows actual uncollected delivered COD', async () => {
    const first = await merchant(),
      second = await merchant();
    await delivered(first);
    await parcel(second);
    const response = await dashboard.dashboard(actor, { merchantId: first });
    expect(response.counts.total).toBe(1);
    expect(response.counts.delivered).toBe(1);
    expect(response.money).toMatchObject([
      {
        currency: 'ILS',
        expectedCod: '100.00',
        uncollectedCod: '100.00',
        collectedCod: '0.00',
        merchantPayables: '-17.00',
      },
    ]);
    const excluded = await dashboard.dashboard(actor, {
      merchantId: first,
      city: 'No fixture matches',
    });
    expect(excluded.counts.total).toBe(0);
    expect(excluded.money).toEqual([]);
    expect(excluded.recentActivity).toEqual([]);
  });
  it('requires explicit driver handback before reassignment and records old/new driver identity snapshots', async () => {
    const merchantId = await merchant(),
      id = await dispatched(merchantId);
    await ops.transition(actor, id, {
      revision: await revision(id),
      status: 'FAILED_DELIVERY',
      note: 'Recipient unreachable',
    });
    const second = await prisma.Worker.create({
      companyId: actor.orgId,
      fullName: 'Second fixture driver',
      phone: '+000000002',
    });
    await expect(
      ops.assignment(actor, id, {
        revision: await revision(id),
        workerId: second.id,
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect((await ops.details(actor, id)).parcel).toMatchObject({
      workerId: driverId,
      custody: 'DRIVER',
      attemptCount: 1,
    });
    await ops.assignment(actor, id, {
      revision: await revision(id),
      workerId: driverId,
    });
    await ops.location(actor, id, {
      revision: await revision(id),
      custody: 'WAREHOUSE',
      locationSource: 'MANUAL_HANDOFF',
      locationLabel: 'Verified warehouse handback',
    });
    await ops.assignment(actor, id, {
      revision: await revision(id),
      workerId: second.id,
    });
    const event = (await ops.details(actor, id)).events.find(
      (event) =>
        event.event === 'DRIVER_ASSIGNED' &&
        event.newWorkerName === 'Second fixture driver',
    );
    expect(event).toMatchObject({
      oldWorkerName: 'Fixture driver',
      newWorkerName: 'Second fixture driver',
      actor: { role: actor.role },
    });
    expect(event).not.toHaveProperty('actorId');
    expect(
      await prisma.ShipmentHistory.where({
        shipmentId: id,
        event: 'DRIVER_ASSIGNED',
        newWorkerId: second.id,
      }).first(),
    ).toMatchObject({ oldWorkerId: driverId, actorId: actor.sub });
    expect((await ops.details(actor, id)).parcel.custody).toBe('WAREHOUSE');
  });
  it('refreshes merchant pickup location on a safe new parcel edit and rejects merchant replacement after handoff', async () => {
    const first = await merchant();
    const second = await activated(
      str(
        (
          await ops.saveMerchant(actor, {
            ...merchantInput(),
            name: 'Searchable storefront',
            pickupAddress: 'Second merchant pickup',
          })
        ).merchant.id,
      ),
    );
    const firstInput = await priced(first);
    const id = str((await ops.saveParcel(actor, firstInput)).parcel.id);
    const edit = await priced(second);
    await ops.saveParcel(actor, { ...edit, revision: await revision(id) }, id);
    expect((await ops.details(actor, id)).parcel).toMatchObject({
      merchantId: second,
      custody: 'MERCHANT',
      locationLabel: 'Second merchant pickup',
      locationSource: 'MERCHANT_ADDRESS',
    });
    expect(
      (
        await ops.parcels(
          actor,
          Object.assign(new PageDto(), { search: 'Searchable storefront' }),
        )
      ).items.map((row) => row.id),
    ).toEqual([id]);
    expect(
      (await dashboard.dashboard(actor, { search: 'Searchable storefront' }))
        .counts.total,
    ).toBe(1);
    await ops.location(actor, id, {
      revision: await revision(id),
      custody: 'COMPANY',
      locationSource: 'MANUAL_HANDOFF',
      locationLabel: 'Company intake desk',
    });
    await expect(
      ops.saveParcel(
        actor,
        { ...(await priced(first)), revision: await revision(id) },
        id,
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect((await ops.details(actor, id)).parcel).toMatchObject({
      merchantId: second,
      locationLabel: 'Company intake desk',
    });
  });
  it('counts only CASH as unremitted driver cash while every method still needs separate remittance confirmation', async () => {
    const merchantId = await merchant();
    for (const method of ['CASH', 'CARD', 'BANK_TRANSFER']) {
      const id = await delivered(merchantId);
      await finance.collect(actor, {
        parcelId: id,
        amount: '100.00',
        method,
        idempotencyKey: key(),
      });
    }
    const result = await dashboard.dashboard(actor, { merchantId });
    expect(result.money).toMatchObject([
      { currency: 'ILS', collectedCod: '300.00', unremittedCash: '100.00' },
    ]);
    expect(
      (
        await finance.collections(
          actor,
          Object.assign(new PageDto(), { merchantId, remitted: false }),
        )
      ).items,
    ).toHaveLength(3);
    expect(
      (await finance.preview(actor, { merchantId, currency: 'ILS' })).preview
        .netPayable,
    ).toBe('-51.00');
  });
  const listQuery = (patch: Partial<ParcelListDto> = {}) =>
    Object.assign(new ParcelListDto(), patch);
  const countsQuery = (patch: Partial<StatusCountsQueryDto> = {}) =>
    Object.assign(new StatusCountsQueryDto(), patch);
  async function atWarehouse(merchantId: string, codAmount = '100.00') {
    const id = await parcel(merchantId, actor, codAmount);
    await transition(id, 'RECEIVED_FROM_MERCHANT');
    await transition(id, 'AT_WAREHOUSE');
    return id;
  }
  it('OD-26 list totals, multi-status/unassigned filters and status counts agree and stay in the company', async () => {
    const merchantId = await merchant();
    const created = await parcel(merchantId, actor, '30.00');
    const received = await parcel(merchantId, actor, '10.00');
    await transition(received, 'RECEIVED_FROM_MERCHANT');
    const warehouse = await atWarehouse(merchantId, '20.00');
    const assigned = await atWarehouse(merchantId, '40.00');
    await ops.assignment(actor, assigned, { revision: await revision(assigned), workerId: driverId });
    const legacy = await parcel(merchantId, actor, '50.00');
    await prisma.Shipment.where({ id: legacy }).update({ status: 'ON_HOLD' });
    const foreignMerchant = await merchant(foreign);
    const foreignParcel = await parcel(foreignMerchant, foreign);

    const all = await ops.parcels(actor, listQuery());
    expect(all).toMatchObject({ total: 5, hasNext: false });
    expect(all.items.map((row) => row.id)).not.toContain(foreignParcel);
    const counts = await ops.statusCounts(actor, countsQuery());
    expect(counts.total).toBe(5);
    expect(counts.statuses.map((row) => row.status)).toEqual([...REACHABLE_STATUSES]);
    expect(Object.fromEntries(counts.statuses.filter((row) => row.count).map((row) => [row.status, row.count]))).toEqual({
      CREATED: 1, RECEIVED_FROM_MERCHANT: 1, AT_WAREHOUSE: 1, ASSIGNED: 1,
    });
    expect(counts.legacy).toEqual([{ status: 'ON_HOLD', count: 1 }]);
    expect(counts.statuses.reduce((sum, row) => sum + row.count, 0) + counts.legacy.reduce((sum, row) => sum + row.count, 0)).toBe(counts.total);

    const several = await ops.parcels(actor, listQuery({ statuses: ['AT_WAREHOUSE', 'ASSIGNED'] }));
    expect(several.total).toBe(2);
    expect(new Set(several.items.map((row) => row.id))).toEqual(new Set([warehouse, assigned]));
    const unassigned = await ops.parcels(actor, listQuery({ unassigned: true }));
    expect(unassigned.total).toBe(4);
    expect(unassigned.items.map((row) => row.id)).not.toContain(assigned);
    expect((await ops.statusCounts(actor, countsQuery({ unassigned: true }))).total).toBe(4);
    await expect(ops.parcels(actor, listQuery({ unassigned: true, workerId: driverId }))).rejects.toMatchObject({ status: 400 });

    const paged = await ops.parcels(actor, listQuery({ pageSize: 2, page: 3 }));
    expect(paged).toMatchObject({ total: 5, hasNext: false });
    expect(paged.items).toHaveLength(1);
    const byCod = await ops.parcels(actor, listQuery({ sort: 'codMinor', direction: 'asc' }));
    expect(byCod.items.map((row) => row.id)).toEqual([received, warehouse, created, assigned, legacy]);

    const row = all.items.find((item) => item.id === assigned)!;
    expect(row).toMatchObject({ merchantName: 'Fixture business', driverName: 'Fixture driver' });
    expect(row.actions).toMatchObject({ assign: true, startReturn: true, transitions: ['OUT_FOR_DELIVERY', 'AT_WAREHOUSE'] });
    const accountant = await ops.parcels({ ...actor, role: 'ACCOUNTANT' }, listQuery());
    expect(accountant.items.every((item) => !item.actions.assign && !item.actions.startReturn && !item.actions.transitions.length)).toBe(true);

    expect((await ops.parcels(actor, listQuery({ merchantId: foreignMerchant }))).total).toBe(0);
    expect((await ops.statusCounts(actor, countsQuery({ merchantId: foreignMerchant }))).total).toBe(0);
    expect((await ops.statusCounts(foreign, countsQuery())).total).toBe(1);
    await expect(ops.statusCounts({ ...actor, role: 'MERCHANT' }, countsQuery())).rejects.toMatchObject({ status: 403 });
    await expect(ops.statusCounts({ ...actor, orgId: '' }, countsQuery())).rejects.toMatchObject({ status: 403 });
  });
  it('OD-29 date-only list, count and dashboard filters use Asia/Hebron business days', async () => {
    const merchantId = await merchant();
    const lateNight = await parcel(merchantId);
    const evening = await parcel(merchantId);
    // 00:30 on 29 Nov in Hebron, but still 28 Nov in UTC.
    await prisma.Shipment.where({ id: lateNight }).update({ createdAt: Temporal.Instant.from('2026-11-28T22:30:00Z') });
    // 23:30 on 28 Nov in Hebron.
    await prisma.Shipment.where({ id: evening }).update({ createdAt: Temporal.Instant.from('2026-11-28T21:30:00Z') });
    const day29 = { from: '2026-11-29', to: '2026-11-29' };
    expect((await ops.parcels(actor, listQuery(day29))).items.map((row) => row.id)).toEqual([lateNight]);
    expect((await ops.parcels(actor, listQuery({ from: '2026-11-28', to: '2026-11-28' }))).items.map((row) => row.id)).toEqual([evening]);
    expect((await ops.statusCounts(actor, countsQuery(day29))).total).toBe(1);
    expect((await dashboard.dashboard(actor, day29)).counts.total).toBe(1);
  });
  it('OD-36 stores structured destination parts, composes destination and clears parts on edit', async () => {
    const merchantId = await merchant();
    const input = await priced(merchantId);
    // OD-105: the listed town must belong to the parcel's zone.
    await new MerchantPricingService(new MerchantPricingRepository(store)).linkLocality(actor, input.zoneId, 'ramallah');
    const created = await ops.saveParcel(actor, {
      ...input,
      destination: 'client text is replaced',
      destinationLocality: 'رام الله',
      destinationArea: 'الماصيون',
      destinationLandmark: 'مقابل البلدية',
    });
    const id = str(created.parcel.id);
    const detail = await ops.details(actor, id);
    // OD-37: details carry the server's own action rules for this role.
    expect(detail.actions).toEqual({
      transitions: ['RECEIVED_FROM_MERCHANT', 'CANCELLED'],
      assign: false,
      startReturn: false,
      advanceReturn: false,
    });
    expect(detail.parcel).toMatchObject({
      destination: 'الماصيون, مقابل البلدية, رام الله',
      destinationLocality: 'رام الله',
      destinationArea: 'الماصيون',
      destinationLandmark: 'مقابل البلدية',
    });
    await ops.saveParcel(
      actor,
      { ...input, destination: 'Plain address', revision: await revision(id) },
      id,
    );
    expect((await ops.details(actor, id)).parcel).toMatchObject({
      destination: 'Plain address',
      destinationLocality: null,
      destinationArea: null,
      destinationLandmark: null,
    });
    await expect(ops.details(foreign, id)).rejects.toMatchObject({ status: 404 });
  });
  it('OD-33 statement, settlement range, fingerprint, saved period and date-only paidAt use Asia/Hebron days', async () => {
    const merchantId = await merchant();
    const entry = async (createdAt: string, amountMinor: bigint, who = actor, owner = merchantId) =>
      (
        await prisma.db.orm.public.MerchantLedgerEntry.create({
          companyId: who.orgId,
          merchantId: owner,
          currency: 'ILS',
          kind: 'ADJUSTMENT',
          amountMinor,
          reason: 'OD-33 boundary fixture',
          actorId: who.sub,
          postingKey: key(),
          createdAt: Temporal.Instant.from(createdAt),
        })
      ).id;
    // 00:30 on 29 Nov in Hebron, while UTC is still 28 Nov.
    const lateNight = await entry('2026-11-28T22:30:00Z', 1000n);
    // 23:30 on 28 Nov in Hebron.
    const evening = await entry('2026-11-28T21:30:00Z', 700n);
    const day29 = { from: '2026-11-29', to: '2026-11-29' };
    const statement = (range: { from: string; to: string }) =>
      finance.statement(actor, merchantId, Object.assign(new PageDto(), range));
    expect((await statement(day29)).items.map((row) => row.id)).toEqual([lateNight]);
    expect(
      (await statement({ from: '2026-11-28', to: '2026-11-28' })).items.map((row) => row.id),
    ).toEqual([evening]);
    const scoped = { merchantId, currency: 'ILS', ...day29 };
    const preview = (await finance.preview(actor, scoped)).preview;
    expect((preview.lines as { ledgerEntryId: string }[]).map((line) => line.ledgerEntryId)).toEqual([lateNight]);
    expect(preview.netPayable).toBe('10.00');
    // The fingerprint binds the Hebron-day instants, not the UTC calendar day.
    const exact = (
      await finance.preview(actor, {
        merchantId,
        currency: 'ILS',
        from: '2026-11-28T22:00:00Z',
        to: '2026-11-29T21:59:59.999999Z',
      })
    ).preview;
    expect(exact.previewHash).toBe(preview.previewHash);
    // Same-day data: totals are unchanged by the zone.
    expect(
      (await finance.preview(actor, { merchantId, currency: 'ILS', from: '2026-11-28', to: '2026-11-29' })).preview
        .netPayable,
    ).toBe('17.00');
    expect((await finance.preview(actor, { merchantId, currency: 'ILS' })).preview.netPayable).toBe('17.00');
    const draft = await finance.draft(actor, {
      ...scoped,
      expectedPreviewHash: str(preview.previewHash),
      idempotencyKey: key(),
    });
    const settlementId = str(draft.settlement.id);
    const saved = await prisma.db.orm.public.MerchantSettlement.where({ id: settlementId }).first();
    expect(saved?.from?.toString()).toBe('2026-11-28T22:00:00Z');
    expect(saved?.to?.toString()).toBe('2026-11-29T21:59:59.999999Z');
    expect(saved?.netPayableMinor).toBe(1000n);
    await finance.finalize(actor, settlementId, { revision: 1, idempotencyKey: key() });
    const today = businessDate(Temporal.Now.instant());
    await finance.pay(actor, settlementId, {
      revision: 2,
      amount: '10.00',
      method: 'CASH',
      reference: 'OD-33 date-only payment',
      paidAt: today,
      idempotencyKey: key(),
    });
    const payment = await prisma.db.orm.public.SettlementPayment.where({ settlementId }).first();
    expect(payment?.paidAt.toString()).toBe(businessDayStart(today).toString());
    // Tenant isolation: another company's same-instant entries never appear.
    const foreignMerchant = await merchant(foreign);
    await entry('2026-11-28T22:30:00Z', 5000n, foreign, foreignMerchant);
    await expect(
      finance.preview(actor, { merchantId: foreignMerchant, currency: 'ILS', ...day29 }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      finance.statement(actor, foreignMerchant, Object.assign(new PageDto(), day29)),
    ).rejects.toMatchObject({ status: 404 });
    expect(
      (await finance.preview(foreign, { merchantId: foreignMerchant, currency: 'ILS', ...day29 })).preview.netPayable,
    ).toBe('50.00');
  });
  it('BR-107 bulk assignment checks every parcel, reports partial failures and audits only successes', async () => {
    const merchantId = await merchant();
    const first = await atWarehouse(merchantId);
    const received = await parcel(merchantId);
    await transition(received, 'RECEIVED_FROM_MERCHANT');
    const notReceived = await parcel(merchantId);
    const stale = await atWarehouse(merchantId);
    const foreignParcel = await parcel(await merchant(foreign), foreign);
    const missing = randomUUID();
    const items = [
      { id: first, revision: await revision(first) },
      { id: notReceived, revision: await revision(notReceived) },
      { id: stale, revision: (await revision(stale)) - 1 },
      { id: foreignParcel, revision: 1 },
      { id: received, revision: await revision(received) },
      { id: missing, revision: 1 },
    ];
    const result = await ops.bulkAssignment(actor, { workerId: driverId, items, note: 'Morning batch' });
    expect(result).toMatchObject({ companyId: actor.orgId, workerId: driverId, succeeded: 2, failed: 4 });
    expect(result.results.map((row) => [row.id, row.ok, row.ok ? row.status : row.error.statusCode])).toEqual([
      [first, true, 'ASSIGNED'],
      [notReceived, false, 409],
      [stale, false, 409],
      [foreignParcel, false, 404],
      [received, true, 'ASSIGNED'],
      [missing, false, 404],
    ]);
    for (const id of [first, received]) {
      const details = await ops.details(actor, id);
      expect(details.parcel).toMatchObject({ status: 'ASSIGNED', workerId: driverId });
      expect(details.events.filter((event) => event.event === 'DRIVER_ASSIGNED')).toHaveLength(1);
    }
    for (const id of [notReceived, stale]) {
      const details = await ops.details(actor, id);
      expect(details.parcel.workerId).toBeNull();
      expect(details.events.filter((event) => event.event === 'DRIVER_ASSIGNED')).toHaveLength(0);
    }
    expect((await ops.details(foreign, foreignParcel)).parcel.workerId).toBeNull();
  });
  it('BR-107 bulk assignment denies roles, foreign drivers and persisted downgrades without partial writes', async () => {
    const merchantId = await merchant();
    const id = await atWarehouse(merchantId);
    const input = async (workerId = driverId) => ({ workerId, items: [{ id, revision: await revision(id) }] });
    for (const role of ['WAREHOUSE', 'ACCOUNTANT', 'MERCHANT'] as const)
      await expect(ops.bulkAssignment({ ...actor, role }, await input())).rejects.toMatchObject({ status: 403 });
    await expect(ops.bulkAssignment(actor, await input(foreignDriverId))).rejects.toMatchObject({ status: 404 });
    await prisma.User.where({ id: actor.sub }).update({ role: 'ACCOUNTANT' });
    const downgraded = await ops.bulkAssignment(actor, await input());
    expect(downgraded).toMatchObject({ succeeded: 0, failed: 1 });
    expect(downgraded.results[0]).toMatchObject({ ok: false, error: { statusCode: 403 } });
    await prisma.User.where({ id: actor.sub }).update({ role: 'COMPANY_ADMIN' });
    expect((await ops.details(actor, id)).parcel.workerId).toBeNull();
  });
  it('BR-107 concurrent bulk assignments of the same parcels assign each parcel exactly once', async () => {
    const merchantId = await merchant();
    const ids = [await atWarehouse(merchantId), await atWarehouse(merchantId), await atWarehouse(merchantId)];
    const secondDriver = (await prisma.Worker.create({ companyId: actor.orgId, fullName: 'Second driver', phone: '+000000002' })).id;
    const items = await Promise.all(ids.map(async (id) => ({ id, revision: await revision(id) })));
    const [a, b] = await Promise.all([
      ops.bulkAssignment(actor, { workerId: driverId, items }),
      ops.bulkAssignment(actor, { workerId: secondDriver, items }),
    ]);
    expect(a.succeeded + b.succeeded).toBe(3);
    expect(a.failed + b.failed).toBe(3);
    for (const row of [...a.results, ...b.results].filter((item) => !item.ok))
      expect(row).toMatchObject({ error: { statusCode: 409 } });
    for (const id of ids) {
      const details = await ops.details(actor, id);
      expect(details.events.filter((event) => event.event === 'DRIVER_ASSIGNED')).toHaveLength(1);
      expect(details.parcel.revision).toBe(items.find((item) => item.id === id)!.revision + 1);
    }
  });
  it("OD-26/OD-30/OD-31 Today's work: attention counts, stage pipeline and important activity stay scoped and role-aware", async () => {
    const empty = await dashboard.dashboard(foreign);
    expect(empty.needsAttention).toEqual({ failedDeliveries: 0, unassigned: 0, pendingPickups: 0, pendingReturns: 0 });
    expect(empty.pipeline.every((row) => row.count === 0)).toBe(true);
    const merchantId = await merchant();
    const failed = await dispatched(merchantId);
    await ops.attempt(actor, failed, { revision: await revision(failed), outcome: 'FAILED', reason: 'Recipient unreachable' });
    await atWarehouse(merchantId);
    const received = await parcel(merchantId);
    await transition(received, 'RECEIVED_FROM_MERCHANT');
    const returning = await atWarehouse(merchantId);
    await ops.startReturn(actor, { parcelId: returning, revision: await revision(returning), reason: 'CUSTOMER_REFUSED' });
    await parcel(merchantId);
    const pickup = (companyId: string, merchant: string, status: string) =>
      prisma.db.orm.public.PickupRequest.create({ companyId, merchantId: merchant, method: 'COMPANY_PICKUP', status, pickupAddress: 'Fixture pickup', createdBy: actor.sub });
    for (const status of ['REQUESTED', 'PROPOSED', 'CONFIRMED', 'RECEIVED', 'CANCELLED']) await pickup(actor.orgId, merchantId, status);
    await pickup(foreign.orgId, await merchant(foreign), 'REQUESTED');

    const today = await dashboard.dashboard(actor);
    expect(today.needsAttention).toEqual({ failedDeliveries: 1, unassigned: 2, pendingPickups: 2, pendingReturns: 1 });
    expect(today.pipeline.map((row) => row.status)).toEqual([...REACHABLE_STATUSES]);
    expect(today.pipeline.reduce((sum, row) => sum + row.count, 0) + today.legacyCount).toBe(today.counts.total);
    expect(today.pipeline.find((row) => row.status === 'AT_WAREHOUSE')?.count).toBe(1);
    expect((await dashboard.dashboard({ ...actor, role: 'ACCOUNTANT' })).needsAttention.pendingPickups).toBeNull();
    expect((await dashboard.dashboard({ ...actor, role: 'WAREHOUSE' })).needsAttention.pendingPickups).toBe(2);

    const activity = today.recentActivity;
    expect(activity.every((row) => typeof row.trackingNumber === 'string' && row.merchantName === 'Fixture business')).toBe(true);
    const important = (await dashboard.dashboard(actor, { importantOnly: true })).recentActivity;
    expect(important.length).toBeGreaterThan(0);
    expect(important.every((row) => row.important)).toBe(true);
    expect(new Set(important.map((row) => row.toStatus))).toEqual(new Set(['ASSIGNED', 'FAILED_DELIVERY', 'RETURN_IN_PROGRESS']));
    expect(important.find((row) => row.toStatus === 'FAILED_DELIVERY')).toMatchObject({ shipmentId: failed, reason: 'Recipient unreachable' });
    expect(important.some((row) => row.toStatus === 'RECEIVED_FROM_MERCHANT')).toBe(false);
    expect(activity.some((row) => row.toStatus === 'RECEIVED_FROM_MERCHANT' && !row.important)).toBe(true);
    expect((await dashboard.dashboard(foreign, { importantOnly: true })).recentActivity).toEqual([]);
  });
  it('OD-29 collection, settlement and return list date filters use Asia/Hebron business days', async () => {
    const merchantId = await merchant();
    const { collectionId } = await remitted(merchantId);
    const draft = await finance.draft(actor, await draftInput(merchantId));
    const settlementId = str(draft.settlement.id);
    const returning = await atWarehouse(merchantId);
    await ops.startReturn(actor, { parcelId: returning, revision: await revision(returning), reason: 'CUSTOMER_REFUSED' });
    // 00:30 on 29 Nov in Hebron while UTC is still 28 Nov.
    const lateNight = Temporal.Instant.from('2026-11-28T22:30:00Z');
    await prisma.db.orm.public.CodCollection.where({ id: collectionId }).update({ collectedAt: lateNight });
    await prisma.db.orm.public.MerchantSettlement.where({ id: settlementId }).update({ createdAt: lateNight });
    await prisma.db.orm.public.ParcelReturn.where({ shipmentId: returning }).update({ createdAt: lateNight });
    const day = (date: string) => Object.assign(new PageDto(), { merchantId, from: date, to: date });
    expect((await finance.collections(actor, day('2026-11-29'))).items.map((row) => row.id)).toEqual([collectionId]);
    expect((await finance.collections(actor, day('2026-11-28'))).items).toEqual([]);
    expect((await finance.settlements(actor, day('2026-11-29'))).items.map((row) => row.id)).toEqual([settlementId]);
    expect((await finance.settlements(actor, day('2026-11-28'))).items).toEqual([]);
    const returnsOn = async (date: string) =>
      (await ops.returns(actor, Object.assign(new PageDto(), { from: date, to: date }))).items.map((row) => row.shipmentId);
    expect(await returnsOn('2026-11-29')).toEqual([returning]);
    expect(await returnsOn('2026-11-28')).toEqual([]);
    expect((await finance.collections(foreign, day('2026-11-29'))).items).toEqual([]);
  });
});

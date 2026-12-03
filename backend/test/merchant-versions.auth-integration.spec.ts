import 'temporal-polyfill/full/global';
import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { businessDate, businessDayStart, addBusinessDays } from '../src/common/business-time.js';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { ParcelStore } from '../src/modules/parcels/parcel-store.js';
import { ParcelLedger } from '../src/modules/parcels/parcel-ledger.js';
import { ParcelOperationsRepository } from '../src/modules/parcels/parcel-operations.repository.js';
import type { TokenPayload } from '../src/modules/auth/token/token.payload.js';
import { MailService } from '../src/modules/mail/mail.service.js';
import { MerchantAccessRepository } from '../src/modules/merchant-access/merchant-access.repository.js';
import { MerchantAccessService } from '../src/modules/merchant-access/merchant-access.service.js';
import { merchantAgreementTerms } from '../src/modules/merchant-access/merchant-agreement.js';
import { MerchantPricingRepository } from '../src/modules/merchant-pricing/merchant-pricing.repository.js';
import { MerchantPricingService } from '../src/modules/merchant-pricing/merchant-pricing.service.js';
import { MerchantPricingVersions } from '../src/modules/merchant-pricing/merchant-pricing-versions.js';
import type { MerchantVersionInputDto } from '../src/modules/merchant-pricing/merchant-pricing.dto.js';
import { MerchantPortalStore } from '../src/modules/merchant-portal/merchant-portal.store.js';
import { MerchantPricingResponsesService } from '../src/modules/merchant-portal/merchant-pricing-versions.service.js';
import { AuthPostgresTestGuard, readAuthPostgresIdentity } from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';
import { deletePricingVersionRows } from './pricing-version-cleanup.js';
import { rowId } from './row-field.js';

const sentMail = new MailService({ sendMail: async () => ({}) } as unknown as ConstructorParameters<typeof MailService>[0]);
/** 10:00 Asia/Hebron on a winter day (UTC+2). */
const START = Temporal.Instant.from('2026-12-03T08:00:00Z');

/**
 * Phase 4 PR-3 (OD-100, OD-101, OD-104, OD-105, OD-106, OD-107, OD-108): two-party approval,
 * effective dates, expiry, the quote engine and zone derivation on disposable PostgreSQL.
 */
describe('Phase 4 PR-3 merchant pricing versions', () => {
  const guard = new AuthPostgresTestGuard();
  const fixtureCompanies: string[] = [];
  let prisma: PrismaService;
  let store: ParcelStore;
  let repository: MerchantPricingRepository;
  let versions: MerchantPricingVersions;
  let pricing: MerchantPricingService;
  let operations: ParcelOperationsRepository;
  let responses: MerchantPricingResponsesService;
  let access: MerchantAccessService;
  let now: Temporal.Instant;
  let admin: TokenPayload;
  let foreign: TokenPayload;

  async function staff(companyId: string, role: 'COMPANY_ADMIN' | 'OPERATIONS' | 'ACCOUNTANT'): Promise<TokenPayload> {
    const user = await prisma.User.create({
      companyId, fullName: `PR-3 ${role}`, password: randomUUID(), email: `${randomUUID()}@example.invalid`, role, isActive: true, isEmailVerified: true,
    });
    return { sub: user.id, orgId: companyId, email: user.email ?? '', role };
  }
  async function company() {
    const row = await prisma.Company.create({ name: 'PR-3 pricing company' });
    fixtureCompanies.push(row.id);
    return staff(row.id, 'COMPANY_ADMIN');
  }
  /** Zones Center (15.00, Ramallah) and North (25.00, Nablus) and plan Standard (v1). */
  async function configure(who: TokenPayload) {
    const center = (await pricing.saveZone(who, { name: 'Center', city: 'Ramallah', baseFee: '15.00', currency: 'ILS' })).zone;
    const north = (await pricing.saveZone(who, { name: 'North', city: 'Nablus', baseFee: '25.00', currency: 'ILS' })).zone;
    await pricing.linkLocality(who, center.id, 'ramallah');
    await pricing.linkLocality(who, north.id, 'nablus');
    const plan = (await pricing.savePlan(who, { name: 'Standard', currency: 'ILS' })).plan;
    if (!plan) throw new Error('Expected plan');
    return { center, north, plan };
  }
  async function merchant(who: TokenPayload, name = 'PR-3 merchant') {
    const row = await prisma.db.orm.public.Merchant.create({
      companyId: who.orgId, name, contactName: 'Owner', phone: '+970591234567', pickupAddress: 'Pickup', city: 'Ramallah',
      currency: 'ILS', deliveryFeeMinor: 1800n, returnFeeMinor: 700n, returnFeePolicy: 'ON_MERCHANT_HANDOFF', serviceFeeMinor: 0n,
      feePayer: 'MERCHANT', activationStatus: 'ACTIVE', legacyActivation: true,
    });
    return row.id;
  }
  async function member(who: TokenPayload, merchantId: string, role: 'OWNER' | 'EMPLOYEE' = 'OWNER'): Promise<TokenPayload> {
    const user = await prisma.User.create({
      companyId: who.orgId, fullName: `Merchant ${role}`, password: randomUUID(), email: `${randomUUID()}@example.invalid`, role: 'MERCHANT', isActive: true, isEmailVerified: true,
    });
    await prisma.db.orm.public.MerchantMembership.create({ userId: user.id, merchantId, companyId: who.orgId, role, status: 'ACTIVE', permissions: [] });
    return { sub: user.id, orgId: who.orgId, email: user.email ?? '', role: 'MERCHANT' };
  }
  const terms = (planId: string, effectiveOn: string, extra: Partial<MerchantVersionInputDto> = {}): MerchantVersionInputDto =>
    ({ planId, discountAmount: '0', returnFee: '9.00', returnFeePolicy: 'ON_MERCHANT_HANDOFF', failureFee: '4.00', effectiveOn, submit: true, ...extra });
  const today = () => businessDate(now);
  const propose = async (who: TokenPayload, merchantId: string, input: MerchantVersionInputDto) => (await pricing.createVersion(who, merchantId, input)).version;
  const respond = (owner: TokenPayload, id: string, revision: number, decision: 'ACCEPT' | 'REJECT' = 'ACCEPT') =>
    responses.respond(owner, id, { revision, decision });
  const fee = async (who: TokenPayload, merchantId: string, zoneId: string, amount = '150.00') =>
    (await pricing.quote(who.orgId, merchantId, zoneId, amount)).snapshot.deliveryFeeMinor;
  const version = (id: string) => prisma.db.orm.public.MerchantPricingVersion.where({ id }).first();
  const statuses = async (merchantId: string) =>
    (await prisma.db.orm.public.MerchantPricingVersion.where({ merchantId }).orderBy((row) => row.sequence.asc()).all()).map((row) => row.status);
  /** A merchant on plan v1 with discount 1.00 (accepted, in force now). */
  async function onboarded(who: TokenPayload, planId: string) {
    const merchantId = await merchant(who);
    const owner = await member(who, merchantId);
    const first = await propose(who, merchantId, terms(planId, today(), { discountAmount: '1.00' }));
    await respond(owner, first.id, first.revision);
    return { merchantId, owner };
  }
  async function publishTariff(who: TokenPayload, planId: string, zoneId: string, feeValue: string) {
    const plan = await prisma.db.orm.public.MerchantPlan.where({ id: planId }).first();
    await pricing.saveTariff(who, planId, zoneId, { revision: plan!.revision, fee: feeValue, discount: '0', promotionDiscount: '0' });
    return (await prisma.db.orm.public.PricingPlanVersion.where({ planId }).orderBy((row) => row.version.desc()).first())!;
  }

  beforeAll(async () => {
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    store = new ParcelStore(prisma);
    repository = new MerchantPricingRepository(store);
    versions = new MerchantPricingVersions(repository, () => now);
    pricing = new MerchantPricingService(repository, versions);
    operations = new ParcelOperationsRepository(store, new ParcelLedger(store), pricing);
    access = new MerchantAccessService(new MerchantAccessRepository(prisma), new ConfigService({ SALT_ROUNDS: 4 }), sentMail, versions);
    responses = new MerchantPricingResponsesService(new MerchantPortalStore(prisma, access), pricing, versions);
  });
  beforeEach(async () => {
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    now = START;
    admin = await company();
    foreign = await company();
  });
  afterAll(async () => {
    await guard.teardown(
      async () => {
        await guard.verify(() => readAuthPostgresIdentity(prisma));
        const orm = prisma.db.orm.public;
        for (const companyId of fixtureCompanies) {
          await orm.ShipmentHistory.where((h) => h.shipment.some((s) => s.companyId.eq(companyId))).deleteAll();
          await prisma.Shipment.where({ companyId }).deleteAll();
          await orm.MerchantAccessEvent.where({ companyId }).deleteAll();
          await orm.MerchantInvitation.where({ companyId }).deleteAll();
          await orm.MerchantMembership.where({ companyId }).deleteAll();
          await deletePricingVersionRows(prisma, companyId);
          await orm.Merchant.where({ companyId }).deleteAll();
          await orm.DeliveryZoneLocality.where({ companyId }).deleteAll();
          await orm.PlanZoneTariff.where({ companyId }).deleteAll();
          await orm.MerchantPlan.where({ companyId }).deleteAll();
          await orm.DeliveryZone.where({ companyId }).deleteAll();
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

  it('never prices a draft or an unanswered proposal; acceptance after the effective date applies from acceptance, never earlier', async () => {
    const { center, plan } = await configure(admin);
    const { merchantId, owner } = await onboarded(admin, plan.id);
    expect(await fee(admin, merchantId, center.id)).toBe(1400n);
    const v2 = await publishTariff(admin, plan.id, center.id, '20.00');
    // Plan edits do not reach the merchant (OD-108).
    expect(await fee(admin, merchantId, center.id)).toBe(1400n);
    const draft = await propose(admin, merchantId, terms(plan.id, today(), { planVersion: v2.version, submit: false }));
    expect(draft.status).toBe('DRAFT');
    expect(await fee(admin, merchantId, center.id)).toBe(1400n);
    const pending = (await pricing.submitVersion(admin, draft.id, { revision: draft.revision })).version;
    expect(pending.status).toBe('PENDING_MERCHANT');
    expect(await fee(admin, merchantId, center.id)).toBe(1400n);
    now = now.add({ hours: 3 });
    const accepted = (await respond(owner, pending.id, pending.revision)).version;
    expect(accepted.status).toBe('ACTIVE');
    // Effective at acceptance (later than 00:00 of the effective date), never retroactive.
    expect(accepted.effectiveFrom).toBe(now.toString());
    expect(Temporal.Instant.compare(Temporal.Instant.from(accepted.effectiveFrom), businessDayStart(today()))).toBe(1);
    expect(await fee(admin, merchantId, center.id)).toBe(2000n);
    expect(await statuses(merchantId)).toEqual(['SUPERSEDED', 'ACTIVE']);
  });
  it('switches exactly at 00:00 Asia/Hebron on the effective date', async () => {
    const { center, plan } = await configure(admin);
    const { merchantId, owner } = await onboarded(admin, plan.id);
    const v2 = await publishTariff(admin, plan.id, center.id, '18.50');
    const tomorrow = addBusinessDays(today(), 1);
    const midnight = businessDayStart(tomorrow);
    expect(midnight.toString()).toBe('2026-12-03T22:00:00Z');
    const proposal = await propose(admin, merchantId, terms(plan.id, tomorrow, { planVersion: v2.version }));
    expect((await respond(owner, proposal.id, proposal.revision)).version.status).toBe('SCHEDULED');
    now = midnight.subtract({ milliseconds: 1 });
    expect(await fee(admin, merchantId, center.id)).toBe(1400n);
    expect(await statuses(merchantId)).toEqual(['ACTIVE', 'SCHEDULED']);
    now = midnight;
    // The new version carries no merchant discount: 18.50 exactly.
    expect(await fee(admin, merchantId, center.id)).toBe(1850n);
    const [old, current] = await prisma.db.orm.public.MerchantPricingVersion.where({ merchantId }).orderBy((row) => row.sequence.asc()).all();
    expect(old).toMatchObject({ status: 'SUPERSEDED' });
    expect(old.supersededAt?.toString()).toBe(midnight.toString());
    expect(current).toMatchObject({ status: 'ACTIVE' });
    expect(current.effectiveFrom.toString()).toBe(midnight.toString());
  });
  it('keeps exact BigInt minor units and the version return terms (OD-106) in the snapshot', async () => {
    const { center, plan } = await configure(admin);
    const merchantId = await merchant(admin);
    const owner = await member(admin, merchantId);
    const v2 = await publishTariff(admin, plan.id, center.id, '12345678901.23');
    const proposal = await propose(admin, merchantId, terms(plan.id, today(), { planVersion: v2.version, discountAmount: '0.01', returnFee: '123456789.99', failureFee: '0.07' }));
    await respond(owner, proposal.id, proposal.revision);
    const { snapshot, preview } = await pricing.quote(admin.orgId, merchantId, center.id, '99999999999999.99');
    expect(snapshot).toMatchObject({
      baseDeliveryFeeMinor: 1234567890123n, discountMinor: 1n, deliveryFeeMinor: 1234567890122n,
      codMinor: 9999999999999999n, returnFeeMinor: 12345678999n, returnFeePolicy: 'ON_MERCHANT_HANDOFF',
    });
    expect(preview.expectedMerchantProceeds).toBe('99987654321098.77');
    // The flat merchant fees no longer apply once the merchant has a version.
    expect(snapshot.returnFeeMinor).not.toBe(700n);
  });
  it('never prices rejected, withdrawn or expired proposals; expiry after 14 days is audited', async () => {
    const { center, plan } = await configure(admin);
    const { merchantId, owner } = await onboarded(admin, plan.id);
    const v2 = await publishTariff(admin, plan.id, center.id, '30.00');
    const rejected = await propose(admin, merchantId, terms(plan.id, today(), { planVersion: v2.version }));
    expect((await responses.respond(owner, rejected.id, { revision: rejected.revision, decision: 'REJECT', reason: 'Too high' })).version)
      .toMatchObject({ status: 'REJECTED', rejectionReason: 'Too high' });
    const withdrawn = await propose(admin, merchantId, terms(plan.id, today(), { planVersion: v2.version }));
    await pricing.withdrawVersion(admin, withdrawn.id, { revision: withdrawn.revision });
    await expect(respond(owner, withdrawn.id, withdrawn.revision + 1)).rejects.toMatchObject({ status: 409 });
    const expiring = await propose(admin, merchantId, terms(plan.id, today(), { planVersion: v2.version }));
    now = now.add({ hours: 14 * 24 }).subtract({ seconds: 1 });
    expect((await version(expiring.id))?.status).toBe('PENDING_MERCHANT');
    now = now.add({ seconds: 1 });
    await expect(respond(owner, expiring.id, expiring.revision)).rejects.toMatchObject({ status: 409, message: 'This pricing proposal has expired' });
    expect((await version(expiring.id))?.status).toBe('EXPIRED');
    expect(await prisma.db.orm.public.MerchantPricingEvent.where({ versionId: expiring.id, action: 'EXPIRED' }).all()).toEqual([
      expect.objectContaining({ actorKind: 'SYSTEM', actorId: null }),
    ]);
    expect(await fee(admin, merchantId, center.id)).toBe(1400n);
    // A new proposal is possible once the expired one is closed.
    expect((await propose(admin, merchantId, terms(plan.id, today(), { planVersion: v2.version }))).status).toBe('PENDING_MERCHANT');
  });
  it('allows one open change per merchant and serializes two concurrent proposals', async () => {
    const { plan } = await configure(admin);
    const { merchantId } = await onboarded(admin, plan.id);
    const results = await Promise.allSettled([
      propose(admin, merchantId, terms(plan.id, today())),
      propose(admin, merchantId, terms(plan.id, today())),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: expect.objectContaining({ status: 409 }) });
    await expect(propose(admin, merchantId, terms(plan.id, today()))).rejects.toMatchObject({ status: 409 });
    await expect(propose(admin, merchantId, terms(plan.id, addBusinessDays(today(), -1)))).rejects.toMatchObject({ status: 400 });
  });
  it('resolves accept versus withdraw races to exactly one outcome', async () => {
    const { center, plan } = await configure(admin);
    const { merchantId, owner } = await onboarded(admin, plan.id);
    const v2 = await publishTariff(admin, plan.id, center.id, '21.00');
    const proposal = await propose(admin, merchantId, terms(plan.id, today(), { planVersion: v2.version }));
    const results = await Promise.allSettled([
      respond(owner, proposal.id, proposal.revision),
      pricing.withdrawVersion(admin, proposal.id, { revision: proposal.revision }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const final = await version(proposal.id);
    expect(['ACTIVE', 'WITHDRAWN']).toContain(final?.status);
    expect(await fee(admin, merchantId, center.id)).toBe(final?.status === 'ACTIVE' ? 2100n : 1400n);
    expect((await statuses(merchantId)).filter((status) => status === 'ACTIVE')).toHaveLength(1);
  });
  it('activates a due version once when quotes race at the switch moment', async () => {
    const { center, plan } = await configure(admin);
    const { merchantId, owner } = await onboarded(admin, plan.id);
    const v2 = await publishTariff(admin, plan.id, center.id, '16.00');
    const tomorrow = addBusinessDays(today(), 1);
    const proposal = await propose(admin, merchantId, terms(plan.id, tomorrow, { planVersion: v2.version }));
    await respond(owner, proposal.id, proposal.revision);
    now = businessDayStart(tomorrow);
    const fees = await Promise.all([1, 2, 3, 4].map(() => fee(admin, merchantId, center.id)));
    expect(fees).toEqual([1600n, 1600n, 1600n, 1600n]);
    expect(await statuses(merchantId)).toEqual(['SUPERSEDED', 'ACTIVE']);
    expect(await prisma.db.orm.public.MerchantPricingEvent.where({ versionId: proposal.id, action: 'ACTIVATED' }).all()).toHaveLength(1);
  });
  it('never changes existing parcels; edits re-price with the original version (OD-107)', async () => {
    const { center, plan } = await configure(admin);
    const { merchantId, owner } = await onboarded(admin, plan.id);
    const original = await pricing.quote(admin.orgId, merchantId, center.id, '150.00');
    const input = {
      merchantId, zoneId: center.id, finalCustomerAmount: '150.00', pricingVersion: original.preview.pricingVersion, collectionMode: 'COD' as const,
      recipientName: 'PR-3 recipient', recipientPhone: '+970591234560', destinationLocality: 'Ramallah', destinationArea: 'Al-Masyoun', description: 'Goods', pieces: 1,
    };
    const created = (await operations.saveParcel(admin, input)).parcel;
    const createdId = rowId(created);
    const before = await prisma.Shipment.where({ id: createdId }).first();
    expect(before).toMatchObject({ deliveryFeeMinor: 1400n, returnFeeMinor: 900n, merchantPricingVersionId: original.snapshot.merchantPricingVersionId });
    const v2 = await publishTariff(admin, plan.id, center.id, '40.00');
    const proposal = await propose(admin, merchantId, terms(plan.id, today(), { planVersion: v2.version, returnFee: '11.00' }));
    await respond(owner, proposal.id, proposal.revision);
    expect(await fee(admin, merchantId, center.id)).toBe(4000n);
    const untouched = await prisma.Shipment.where({ id: createdId }).first();
    expect(untouched).toEqual(before);
    // The edit is priced with the version the parcel was created with, not the new one.
    const requote = await pricing.quote(admin.orgId, merchantId, center.id, '160.00', undefined, {
      original: { merchantPricingVersionId: before!.merchantPricingVersionId, createdAt: before!.createdAt },
    });
    expect(requote.snapshot.deliveryFeeMinor).toBe(1400n);
    const edited = (await operations.saveParcel(admin, { ...input, finalCustomerAmount: '160.00', pricingVersion: requote.preview.pricingVersion, revision: before!.revision }, createdId)).parcel;
    const after = await prisma.Shipment.where({ id: rowId(edited) }).first();
    expect(after).toMatchObject({ deliveryFeeMinor: 1400n, codMinor: 16000n, returnFeeMinor: 900n, merchantPricingVersionId: before!.merchantPricingVersionId });
  });
  it('derives the zone from the destination town and refuses towns outside the delivery area (OD-105)', async () => {
    const { center, north, plan } = await configure(admin);
    const { merchantId } = await onboarded(admin, plan.id);
    await store.write(admin, 'manageParcels', 'read', async (tx, companyId) => {
      expect(await pricing.resolveZone(tx, companyId, { localityId: 'ramallah' })).toBe(center.id);
      expect(await pricing.resolveZone(tx, companyId, { zoneId: north.id, locality: 'نابلس' })).toBe(north.id);
      await expect(pricing.resolveZone(tx, companyId, { zoneId: north.id, localityId: 'ramallah' })).rejects.toMatchObject({ status: 400 });
      await expect(pricing.resolveZone(tx, companyId, { localityId: 'hebron' })).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/^OUTSIDE_DELIVERY_AREA/) });
      await expect(pricing.resolveZone(tx, companyId, { localityId: 'not-a-town' })).rejects.toMatchObject({ status: 400 });
      // Free text that names no listed town keeps the given zone.
      expect(await pricing.resolveZone(tx, companyId, { zoneId: north.id, locality: 'Unlisted hamlet' })).toBe(north.id);
    });
    expect((await pricing.quoteDestination(admin.orgId, merchantId, { localityId: 'nablus' }, '150.00')).preview.deliveryZoneId).toBe(north.id);
    await expect(pricing.quoteDestination(admin.orgId, merchantId, { localityId: 'jericho' }, '150.00')).rejects.toMatchObject({ status: 400 });
    const quote = await pricing.quote(admin.orgId, merchantId, north.id, '150.00');
    await expect(operations.saveParcel(admin, {
      merchantId, zoneId: north.id, finalCustomerAmount: '150.00', pricingVersion: quote.preview.pricingVersion, collectionMode: 'COD',
      recipientName: 'PR-3 recipient', recipientPhone: '+970591234560', destinationLocality: 'Ramallah', description: 'Goods', pieces: 1,
    })).rejects.toMatchObject({ status: 400 });
  });
  it('limits proposals to the company administrator and responses to the merchant owner (OD-14, OD-100)', async () => {
    const { plan } = await configure(admin);
    const { merchantId, owner } = await onboarded(admin, plan.id);
    const employee = await member(admin, merchantId, 'EMPLOYEE');
    const proposal = await propose(admin, merchantId, terms(plan.id, today()));
    for (const role of ['OPERATIONS', 'ACCOUNTANT'] as const) {
      const user = await staff(admin.orgId, role);
      await expect(Promise.resolve().then(() => pricing.createVersion(user, merchantId, terms(plan.id, today())))).rejects.toMatchObject({ status: 403 });
      await expect(Promise.resolve().then(() => pricing.withdrawVersion(user, proposal.id, { revision: proposal.revision }))).rejects.toMatchObject({ status: 403 });
      await expect(Promise.resolve().then(() => pricing.proposePlanVersion(user, plan.id, { version: 1, effectiveOn: today() }))).rejects.toMatchObject({ status: 403 });
      await expect(Promise.resolve().then(() => pricing.setDefaultPlan(user, plan.id, { isDefault: true }))).rejects.toMatchObject({ status: 403 });
    }
    await expect(respond(employee, proposal.id, proposal.revision)).rejects.toMatchObject({ status: 403 });
    // A company administrator token cannot answer for the merchant.
    await expect(respond(admin, proposal.id, proposal.revision)).rejects.toMatchObject({ status: 403 });
    expect((await version(proposal.id))?.status).toBe('PENDING_MERCHANT');
    expect((await respond(owner, proposal.id, proposal.revision)).version.status).toBe('ACTIVE');
  });
  it('keeps merchants and companies apart: merchant A cannot answer B, company A cannot touch B', async () => {
    const { plan } = await configure(admin);
    const a = await onboarded(admin, plan.id);
    const b = await onboarded(admin, plan.id);
    const forB = await propose(admin, b.merchantId, terms(plan.id, today()));
    await expect(respond(a.owner, forB.id, forB.revision)).rejects.toMatchObject({ status: 404 });
    const theirs = await configure(foreign);
    const c = await onboarded(foreign, theirs.plan.id);
    const forC = await propose(foreign, c.merchantId, terms(theirs.plan.id, today()));
    await expect(pricing.createVersion(admin, c.merchantId, terms(plan.id, today()))).rejects.toMatchObject({ status: 404 });
    await expect(pricing.withdrawVersion(admin, forC.id, { revision: forC.revision })).rejects.toMatchObject({ status: 404 });
    await expect(pricing.merchantVersions(admin, c.merchantId)).rejects.toMatchObject({ status: 404 });
    // A foreign plan cannot be proposed to an own merchant.
    await expect(pricing.createVersion(admin, a.merchantId, terms(theirs.plan.id, today()))).rejects.toMatchObject({ status: 404 });
    await expect(respond(a.owner, forC.id, forC.revision)).rejects.toMatchObject({ status: 404 });
    expect((await version(forB.id))?.status).toBe('PENDING_MERCHANT');
    expect((await version(forC.id))?.status).toBe('PENDING_MERCHANT');
  });
  it('proposes a new plan version to every merchant on the plan; others keep their version (OD-108)', async () => {
    const { center, plan } = await configure(admin);
    const one = await onboarded(admin, plan.id);
    const two = await onboarded(admin, plan.id);
    const busy = await onboarded(admin, plan.id);
    await propose(admin, busy.merchantId, terms(plan.id, today()));
    const v2 = await publishTariff(admin, plan.id, center.id, '22.00');
    const result = await pricing.proposePlanVersion(admin, plan.id, { version: v2.version, effectiveOn: today() });
    expect(result.proposed.sort()).toEqual([one.merchantId, two.merchantId].sort());
    expect(result.skipped).toEqual([{ merchantId: busy.merchantId, reason: 'OPEN_CHANGE' }]);
    const proposals = await prisma.db.orm.public.MerchantPricingVersion.where({ batchId: result.batchId }).all();
    expect(proposals.map((row) => [row.status, row.planVersionId, row.discountMinor, row.returnFeeMinor])).toEqual([
      ['PENDING_MERCHANT', v2.id, 100n, 900n], ['PENDING_MERCHANT', v2.id, 100n, 900n],
    ]);
    const mine = proposals.find((row) => row.merchantId === one.merchantId)!;
    await respond(one.owner, mine.id, mine.revision);
    expect(await fee(admin, one.merchantId, center.id)).toBe(2100n);
    expect(await fee(admin, two.merchantId, center.id)).toBe(1400n);
  });
  it('gives new merchants the default plan, approved by accepting the invitation and agreement (OD-104)', async () => {
    const { center, plan } = await configure(admin);
    await pricing.setDefaultPlan(admin, plan.id, { isDefault: true });
    const created = (await operations.saveMerchant(admin, {
      name: 'Default plan shop', contactName: 'Owner', phone: '+970599123456', city: 'Ramallah', pickupAddress: 'Pickup',
      currency: 'ILS', deliveryFee: '0', returnFee: '6.00', returnFeePolicy: 'ON_MERCHANT_HANDOFF', serviceFee: '0', feePayer: 'MERCHANT',
    })).merchant;
    const merchantId = String(created.id);
    const [initial] = await prisma.db.orm.public.MerchantPricingVersion.where({ merchantId }).all();
    expect(initial).toMatchObject({ status: 'PENDING_MERCHANT', initial: true, planId: plan.id, returnFeeMinor: 600n, expiresAt: null });
    const agreement = await prisma.db.transaction((tx) => merchantAgreementTerms(tx, merchantId, admin.orgId));
    expect(agreement.pricingVersion).toMatchObject({ id: initial.id, planName: 'Standard', planVersion: 1, returnFee: '6.00', failureFee: '0.00' });
    await expect(pricing.quote(admin.orgId, merchantId, center.id, '150.00')).rejects.toMatchObject({ status: 400 });
    const issued = await access.issueByAdmin(admin, merchantId, { email: `${randomUUID()}@example.invalid`, role: 'OWNER', permissions: [] });
    const preview = await access.previewInvitation({ token: issued.token });
    await access.accept({ token: issued.token, name: 'Default owner', password: 'Pr3-password!', acceptAgreement: true, agreementRevision: preview.agreement?.merchantRevision });
    expect(await version(initial.id)).toMatchObject({ status: 'ACTIVE' });
    expect(await prisma.db.orm.public.Merchant.where({ id: merchantId }).first()).toMatchObject({ activationStatus: 'ACTIVE', planId: plan.id });
    expect(await fee(admin, merchantId, center.id)).toBe(1500n);
    // Plan assignment for an ACTIVE merchant is now a proposal that changes nothing yet.
    const merchantRow = await prisma.db.orm.public.Merchant.where({ id: merchantId }).first();
    const assigned = await pricing.assignPlan(admin, merchantId, { planId: plan.id, revision: merchantRow!.revision, discountAmount: '5.00' });
    expect(assigned.status).toBe('PENDING_MERCHANT');
    expect(await fee(admin, merchantId, center.id)).toBe(1500n);
  });
});

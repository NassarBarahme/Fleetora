import { randomBytes, randomUUID } from 'node:crypto';
import * as bcrypt from 'bcrypt';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { OnboardingRepository } from '../src/modules/onboarding/onboarding.repository.js';
import type { TokenPayload, UserRole } from '../src/modules/auth/token/token.payload.js';
import {
  AuthPostgresTestGuard,
  readAuthPostgresIdentity,
} from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';
import { deletePricingVersionRows } from './pricing-version-cleanup.js';

const companyId = '81111111-1111-4111-8111-111111111111';
const otherCompanyId = '82222222-2222-4222-8222-222222222222';
const adminId = '83333333-3333-4333-8333-333333333331';
const secondAdminId = '83333333-3333-4333-8333-333333333332';
const otherAdminId = '83333333-3333-4333-8333-333333333333';
const staffId = '83333333-3333-4333-8333-333333333334';
const actor = (sub: string, orgId: string, role: TokenPayload['role'] = 'COMPANY_ADMIN'): TokenPayload => ({
  sub,
  orgId,
  role,
  email: `${sub}@example.invalid`,
});
const admin = actor(adminId, companyId);
const secondAdmin = actor(secondAdminId, companyId);
const otherAdmin = actor(otherAdminId, otherCompanyId);

describe('OD-47/48/49 onboarding checklist against disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  let prisma: PrismaService;
  let repository: OnboardingRepository;

  async function cleanup() {
    guard.assertVerified();
    const orm = prisma.db.orm.public;
    for (const id of [companyId, otherCompanyId]) {
      await orm.OnboardingDismissal.where({ companyId: id }).deleteAll();
      await prisma.Shipment.where({ companyId: id }).deleteAll();
      await orm.MerchantInvitation.where({ companyId: id }).deleteAll();
      await deletePricingVersionRows(prisma, id);
      await orm.Merchant.where({ companyId: id }).deleteAll();
      await orm.PlanZoneTariff.where({ companyId: id }).deleteAll();
      await orm.DeliveryZoneLocality.where({ companyId: id }).deleteAll();
      await orm.MerchantPlan.where({ companyId: id }).deleteAll();
      await orm.DeliveryZone.where({ companyId: id }).deleteAll();
      await orm.DriverAccount.where({ companyId: id }).deleteAll();
      await prisma.Worker.where({ companyId: id }).deleteAll();
      await orm.CompanyHeadquarters.where({ companyId: id }).deleteAll();
      await prisma.User.where({ companyId: id }).deleteAll();
      await deleteCompanySubscriptionRows(prisma, { id });
      await prisma.Company.where({ id }).delete();
    }
  }
  async function user(id: string, company: string, role: UserRole, isActive = true) {
    await prisma.User.create({
      id,
      companyId: company,
      role,
      fullName: `Fictional ${role}`,
      email: role === 'DRIVER' ? null : `${id}@example.invalid`,
      password: await bcrypt.hash(randomBytes(16).toString('hex'), 4),
      isActive,
      isEmailVerified: true,
    });
  }
  async function merchant(company: string) {
    return (
      await prisma.db.orm.public.Merchant.create({
        companyId: company,
        name: 'Fictional merchant',
        contactName: 'Fictional owner',
        phone: '+970599000000',
        pickupAddress: 'Fictional address',
        city: 'Ramallah',
        currency: 'ILS',
        deliveryFeeMinor: 1500n,
        returnFeeMinor: 500n,
        serviceFeeMinor: 0n,
        feePayer: 'MERCHANT',
      })
    ).id;
  }
  async function invite(company: string, merchantId: string, issuedById: string, role = 'OWNER') {
    await prisma.db.orm.public.MerchantInvitation.create({
      companyId: company,
      merchantId,
      email: `${randomUUID()}@example.invalid`,
      role,
      permissions: [],
      tokenHash: randomBytes(32).toString('hex'),
      issuedById,
      expiresAt: Temporal.Now.instant().add({ hours: 48 }),
    });
  }
  async function driver(company: string, phone: string, isActive = true) {
    const workerId = randomUUID(), userId = randomUUID();
    await prisma.Worker.create({ id: workerId, companyId: company, fullName: 'Fictional driver', phone, status: 'ACTIVE' });
    await user(userId, company, 'DRIVER', isActive);
    await prisma.db.orm.public.DriverAccount.create({ companyId: company, workerId, userId, phone });
  }
  const steps = async (who = admin) =>
    Object.fromEntries((await repository.status(who)).steps.map((step) => [step.step, step.done]));

  beforeAll(async () => {
    prisma = new PrismaService();
    repository = new OnboardingRepository(prisma);
    await guard.verify(() => readAuthPostgresIdentity(prisma));
  });
  beforeEach(async () => {
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    await cleanup();
    for (const id of [companyId, otherCompanyId])
      await prisma.Company.create({ id, name: 'Fictional onboarding test', plan: 'TRIAL', suspended: false });
    await user(adminId, companyId, 'COMPANY_ADMIN');
    await user(secondAdminId, companyId, 'COMPANY_ADMIN');
    await user(staffId, companyId, 'OPERATIONS');
    await user(otherAdminId, otherCompanyId, 'COMPANY_ADMIN');
  });
  afterAll(async () => {
    await guard.teardown(
      async () => {
        await guard.verify(() => readAuthPostgresIdentity(prisma));
        await cleanup();
      },
      async () => {
        await prisma?.db.close();
      },
    );
  });

  it('a new company starts at 0 of 5 and is visible', async () => {
    expect(await repository.status(admin)).toMatchObject({
      companyId,
      completed: 0,
      total: 5,
      dismissed: false,
      visible: true,
    });
  });

  it('each step follows real data in this company only; another company never counts', async () => {
    // Everything done in the other company must not leak into this one.
    await prisma.db.orm.public.CompanyHeadquarters.create({ companyId: otherCompanyId, latitude: 31.9, longitude: 35.2 });
    const foreignZone = await prisma.db.orm.public.DeliveryZone.create({ companyId: otherCompanyId, name: 'Z', city: 'Ramallah', baseFeeMinor: 1500n, currency: 'ILS' });
    await prisma.db.orm.public.DeliveryZoneLocality.create({ companyId: otherCompanyId, zoneId: foreignZone.id, localityId: 'ramallah', createdById: otherAdminId });
    await driver(otherCompanyId, '+970599100301');
    const foreignMerchant = await merchant(otherCompanyId);
    await invite(otherCompanyId, foreignMerchant, otherAdminId);
    await prisma.Shipment.create({ companyId: otherCompanyId, requestedBy: otherAdminId, destination: 'Fictional', status: 'CREATED' });
    expect((await repository.status(admin)).completed).toBe(0);
    expect((await repository.status(otherAdmin)).completed).toBe(5);

    await prisma.db.orm.public.CompanyHeadquarters.create({ companyId, latitude: 31.9, longitude: 35.2 });
    expect(await steps()).toMatchObject({ HEADQUARTERS: true, PRICED_ZONE: false });

    // OD-48: a free zone or an inactive priced zone cannot price a parcel.
    const free = await prisma.db.orm.public.DeliveryZone.create({ companyId, name: 'Free', city: 'Ramallah', baseFeeMinor: 0n, currency: 'ILS' });
    const off = await prisma.db.orm.public.DeliveryZone.create({ companyId, name: 'Off', city: 'Ramallah', baseFeeMinor: 1500n, currency: 'ILS', active: false });
    expect((await steps()).PRICED_ZONE).toBe(false);
    // OD-48/OD-105: a linked town alone is not a price, and a price needs a linked town.
    await prisma.db.orm.public.DeliveryZoneLocality.create({ companyId, zoneId: off.id, localityId: 'jenin', createdById: adminId });
    expect((await steps()).PRICED_ZONE).toBe(false);
    const priced = await prisma.db.orm.public.DeliveryZone.create({ companyId, name: 'Priced', city: 'Ramallah', baseFeeMinor: 1500n, currency: 'ILS' });
    expect((await steps()).PRICED_ZONE).toBe(false);
    await prisma.db.orm.public.DeliveryZoneLocality.create({ companyId, zoneId: priced.id, localityId: 'ramallah', createdById: adminId });
    expect((await steps()).PRICED_ZONE).toBe(true);
    await prisma.db.orm.public.DeliveryZoneLocality.where({ companyId, zoneId: priced.id }).deleteAll();
    const plan = await prisma.db.orm.public.MerchantPlan.create({ companyId, name: 'Plan', currency: 'ILS' });
    await prisma.db.orm.public.PlanZoneTariff.create({ companyId, planId: plan.id, zoneId: free.id, feeMinor: 1200n });
    expect((await steps()).PRICED_ZONE).toBe(false);
    await prisma.db.orm.public.DeliveryZoneLocality.create({ companyId, zoneId: free.id, localityId: 'nablus', createdById: adminId });
    expect((await steps()).PRICED_ZONE).toBe(true);

    // OD-44 rule: only a driver account with an active login counts.
    await driver(companyId, '+970599100302', false);
    expect((await steps()).DRIVER_APP).toBe(false);
    await driver(companyId, '+970599100303');
    expect((await steps()).DRIVER_APP).toBe(true);

    const pending = await merchant(companyId);
    await merchant(companyId); // never invited
    await invite(companyId, pending, adminId, 'EMPLOYEE');
    expect((await steps()).MERCHANT).toBe(false);
    await invite(companyId, pending, adminId);
    const status = await repository.status(admin);
    expect(status.steps.find((step) => step.step === 'MERCHANT')).toEqual({
      step: 'MERCHANT',
      done: true,
      progress: { activated: 0, invited: 1 },
    });
    // A grandfathered ACTIVE merchant counts as invited and activated.
    const legacy = await merchant(companyId);
    await prisma.db.orm.public.Merchant.where({ id: legacy }).update({ activationStatus: 'ACTIVE', legacyActivation: true });
    expect((await repository.status(admin)).steps.find((step) => step.step === 'MERCHANT')?.progress).toEqual({
      activated: 1,
      invited: 2,
    });

    expect((await steps()).FIRST_PARCEL).toBe(false);
    await prisma.Shipment.create({ companyId, requestedBy: adminId, destination: 'Fictional', status: 'CREATED' });
    expect(await repository.status(admin)).toMatchObject({ completed: 5, visible: false });
  });

  it('only a persisted Company Admin may read or dismiss it', async () => {
    for (const role of ['ACCOUNTANT', 'OPERATIONS', 'WAREHOUSE', 'MERCHANT', 'DRIVER'] as const) {
      const who = actor(staffId, companyId, role);
      await expect(repository.status(who)).rejects.toMatchObject({ status: 403 });
      await expect(repository.dismiss(who)).rejects.toMatchObject({ status: 403 });
    }
    await expect(repository.status({ ...admin, orgId: '' })).rejects.toMatchObject({ status: 403 });
    // A token still saying COMPANY_ADMIN cannot dismiss once the stored role changed.
    await prisma.User.where({ id: adminId }).update({ role: 'OPERATIONS' });
    await expect(repository.dismiss(admin)).rejects.toMatchObject({ status: 403 });
    expect(await prisma.db.orm.public.OnboardingDismissal.where({ companyId }).all()).toHaveLength(0);
  });

  it('OD-49 dismissal is per user, idempotent and never crosses companies', async () => {
    await expect(repository.dismiss(admin)).resolves.toMatchObject({ companyId, dismissed: true, visible: false });
    await expect(repository.dismiss(admin)).resolves.toMatchObject({ dismissed: true });
    expect(await prisma.db.orm.public.OnboardingDismissal.where({ companyId }).all()).toHaveLength(1);
    expect(await repository.status(admin)).toMatchObject({ dismissed: true, visible: false });
    expect(await repository.status(secondAdmin)).toMatchObject({ dismissed: false, visible: true });
    expect(await repository.status(otherAdmin)).toMatchObject({ dismissed: false, visible: true });
    // A user id paired with another company cannot write a dismissal there.
    await expect(repository.dismiss({ ...admin, orgId: otherCompanyId })).rejects.toMatchObject({ status: 403 });
    expect(await prisma.db.orm.public.OnboardingDismissal.where({ companyId: otherCompanyId }).all()).toHaveLength(0);
  });
});

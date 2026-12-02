import 'temporal-polyfill/full/global';
import { ConfigService } from '@nestjs/config';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcrypt';
import { Temporal } from 'temporal-polyfill';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MerchantAccessRepository } from '../src/modules/merchant-access/merchant-access.repository.js';
import { MerchantAccessService } from '../src/modules/merchant-access/merchant-access.service.js';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { MailService } from '../src/modules/mail/mail.service.js';

// Records outgoing mail instead of using SMTP; persistence is what is under test.
const sentMail = new MailService({
  sendMail: async () => ({}),
} as unknown as ConstructorParameters<typeof MailService>[0]);
import {
  AuthPostgresTestGuard,
  readAuthPostgresIdentity,
} from './auth-postgres.safety.js';
import { deleteCompanySubscriptionRows } from './company-subscription-cleanup.js';

describe('merchant identity on disposable PostgreSQL', () => {
  const guard = new AuthPostgresTestGuard();
  const companies: string[] = [];
  const unattachedUsers: string[] = [];
  const password = 'MerchantPass1';
  let prisma: PrismaService;
  let service: MerchantAccessService;
  let admin: { sub: string };
  let foreignAdmin: { sub: string };
  let companyId: string;
  let merchantId: string;
  let foreignMerchantId: string;
  const email = () => `${randomUUID()}@example.invalid`;
  it('OD-14 Operations cannot read, issue or revoke own or foreign merchant invitations', async () => {
    await prisma.User.where({ id: admin.sub }).update({ role: 'OPERATIONS' });
    for (const id of [merchantId, foreignMerchantId]) {
      await expect(service.invitations(admin, id)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.issueByAdmin(admin, id, { email: email(), role: 'OWNER' })).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.revoke(admin, randomUUID(), id)).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  async function companyFixture() {
    const company = await prisma.Company.create({
      name: 'Isolated merchant access fixture',
    });
    companies.push(company.id);
    const user = await prisma.User.create({
      fullName: 'Invitation issuer',
      email: email(),
      password: 'unused-test-hash',
      companyId: company.id,
      role: 'COMPANY_ADMIN',
      isActive: true,
      isEmailVerified: true,
    });
    const merchant = await prisma.db.orm.public.Merchant.create({
      companyId: company.id,
      name: 'Fixture merchant',
      contactName: 'Fixture owner',
      phone: '+970599000000',
      pickupAddress: 'Fixture address',
      city: 'Fixture city',
      currency: 'ILS',
      deliveryFeeMinor: 1500n,
      returnFeeMinor: 500n,
      serviceFeeMinor: 0n,
      feePayer: 'MERCHANT',
    });
    return {
      companyId: company.id,
      merchantId: merchant.id,
      actor: { sub: user.id },
    };
  }
  /** OD-13: what the invitee was shown, echoed back as explicit acceptance. */
  async function agree(token: string) {
    const preview = await service.previewInvitation({ token });
    return preview.requiresAgreement && preview.agreement
      ? {
          acceptAgreement: true,
          agreementRevision: preview.agreement.merchantRevision,
        }
      : {};
  }
  async function activate(role: 'OWNER' | 'EMPLOYEE' = 'OWNER') {
    const invitation = await service.issueByAdmin(admin, merchantId, {
      email: email(),
      role,
    });
    const result = await service.accept({
      token: invitation.token,
      name: 'Invited person',
      password,
      ...(await agree(invitation.token)),
    });
    const user = await prisma.User.where({ email: result.email }).first();
    if (!user) throw new Error('Accepted identity was not persisted');
    return { user, actor: { sub: user.id }, invitation };
  }

  beforeAll(async () => {
    prisma = new PrismaService();
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    service = new MerchantAccessService(
      new MerchantAccessRepository(prisma),
      new ConfigService({ SALT_ROUNDS: 4 }),
      sentMail,
    );
  });
  beforeEach(async () => {
    await guard.verify(() => readAuthPostgresIdentity(prisma));
    const local = await companyFixture();
    const foreign = await companyFixture();
    companyId = local.companyId;
    merchantId = local.merchantId;
    admin = local.actor;
    foreignAdmin = foreign.actor;
    foreignMerchantId = foreign.merchantId;
  });
  afterAll(async () => {
    await guard.teardown(
      async () => {
        await guard.verify(() => readAuthPostgresIdentity(prisma));
        for (const fixture of companies) {
          await prisma.db.orm.public.MerchantAccessEvent.where({
            companyId: fixture,
          }).deleteAll();
          await prisma.db.orm.public.MerchantInvitation.where({
            companyId: fixture,
          }).deleteAll();
          await prisma.db.orm.public.MerchantMembership.where({
            companyId: fixture,
          }).deleteAll();
          await prisma.db.orm.public.Merchant.where({
            companyId: fixture,
          }).deleteAll();
          await prisma.User.where({ companyId: fixture }).deleteAll();
          await deleteCompanySubscriptionRows(prisma, { id: fixture });
          await prisma.Company.where({ id: fixture }).delete();
        }
        for (const id of unattachedUsers)
          await prisma.User.where({ id }).delete();
      },
      async () => {
        await prisma?.db.close();
      },
    );
  });

  it('activates an owner and denies token replay while preserving hash-only persistence', async () => {
    const { actor, user, invitation } = await activate();
    expect(user).toMatchObject({
      role: 'MERCHANT',
      companyId,
      isEmailVerified: true,
      isActive: true,
    });
    expect(await bcrypt.compare(password, user.password)).toBe(true);
    expect(await service.resolve(actor, 'FINANCE_VIEW')).toMatchObject({
      merchantId,
      companyId,
      owner: true,
    });
    await expect(
      service.accept({ token: invitation.token, password }),
    ).rejects.toThrow('Invalid or expired invitation');
    const stored = await prisma.db.orm.public.MerchantInvitation.where({
      id: invitation.id,
    }).first();
    expect(stored?.tokenHash).not.toBe(invitation.token);
    const list = await service.invitations(actor);
    expect(list.items[0]).toMatchObject({
      id: invitation.id,
      state: 'ACCEPTED',
    });
    expect(list.items[0]).not.toHaveProperty('tokenHash');
    expect(list.items[0]).not.toHaveProperty('token');
  });

  it('revokes and expires pending invitations without activating an account', async () => {
    const revoked = await service.issueByAdmin(admin, merchantId, {
      email: email(),
      role: 'OWNER',
    });
    await service.revoke(admin, revoked.id, merchantId);
    await expect(
      service.accept({
        token: revoked.token,
        name: 'Revoked recipient',
        password,
      }),
    ).rejects.toThrow('Invalid or expired invitation');
    const expired = await service.issueByAdmin(admin, merchantId, {
      email: email(),
      role: 'OWNER',
    });
    await prisma.db.orm.public.MerchantInvitation.where({
      id: expired.id,
    }).update({ expiresAt: Temporal.Now.instant().subtract({ minutes: 1 }) });
    await expect(
      service.accept({
        token: expired.token,
        name: 'Expired recipient',
        password,
      }),
    ).rejects.toThrow('Invalid or expired invitation');
    expect(
      await prisma.User.where({ email: revoked.email }).first(),
    ).toBeNull();
    expect(
      await prisma.User.where({ email: expired.email }).first(),
    ).toBeNull();
  });

  describe('OD-50 resend owner invitation', () => {
    const state = async (id: string) =>
      prisma.db.orm.public.MerchantInvitation.where({ id }).first();

    it('revokes every open owner link and issues one new link to the same email atomically', async () => {
      const ownerEmail = email();
      const older = await service.issueByAdmin(admin, merchantId, { email: email(), role: 'OWNER' });
      const target = await service.issueByAdmin(admin, merchantId, { email: ownerEmail, role: 'OWNER' });
      const resent = await service.resendByAdmin(admin, merchantId, target.id);
      expect(resent).toMatchObject({
        companyId,
        merchantId,
        email: ownerEmail,
        role: 'OWNER',
        state: 'PENDING',
      });
      expect(resent.id).not.toBe(target.id);
      expect(resent.token).toMatch(/^[a-f0-9]{64}$/);
      expect(resent.token).not.toBe(target.token);
      expect(resent.activationUrl).toContain(`/merchant/activate#token=${resent.token}`);
      expect((await state(target.id))?.revokedAt).not.toBeNull();
      expect((await state(older.id))?.revokedAt).not.toBeNull();
      for (const token of [target.token, older.token])
        await expect(service.previewInvitation({ token })).rejects.toThrow('Invalid or expired invitation');
      await expect(service.previewInvitation({ token: resent.token })).resolves.toMatchObject({
        requiresAgreement: true,
      });
      const open = (await service.invitations(admin, merchantId)).items.filter(
        (item) => item.state === 'PENDING' && item.role === 'OWNER',
      );
      expect(open.map((item) => item.id)).toEqual([resent.id]);
    });

    it('resends an expired invitation', async () => {
      const expired = await service.issueByAdmin(admin, merchantId, { email: email(), role: 'OWNER' });
      await prisma.db.orm.public.MerchantInvitation.where({ id: expired.id }).update({
        expiresAt: Temporal.Now.instant().subtract({ minutes: 1 }),
      });
      const resent = await service.resendByAdmin(admin, merchantId, expired.id);
      expect(resent.email).toBe(expired.email);
      expect((await state(expired.id))?.revokedAt).not.toBeNull();
    });

    it('refuses accepted and revoked invitations without issuing a new link', async () => {
      const revoked = await service.issueByAdmin(admin, merchantId, { email: email(), role: 'OWNER' });
      await service.revoke(admin, revoked.id, merchantId);
      const before = (await service.invitations(admin, merchantId)).items.length;
      await expect(service.resendByAdmin(admin, merchantId, revoked.id)).rejects.toBeInstanceOf(ConflictException);
      const { invitation } = await activate();
      await expect(service.resendByAdmin(admin, merchantId, invitation.id)).rejects.toBeInstanceOf(ConflictException);
      expect((await service.invitations(admin, merchantId)).items.length).toBe(before + 1);
    });

    it('rolls back the revocation when the merchant is paused', async () => {
      const pending = await service.issueByAdmin(admin, merchantId, { email: email(), role: 'OWNER' });
      await prisma.db.orm.public.Merchant.where({ id: merchantId }).update({ active: false });
      try {
        await expect(service.resendByAdmin(admin, merchantId, pending.id)).rejects.toBeInstanceOf(NotFoundException);
      } finally {
        await prisma.db.orm.public.Merchant.where({ id: merchantId }).update({ active: true });
      }
      expect((await state(pending.id))?.revokedAt).toBeNull();
    });

    it('never resends another company invitation or one addressed through another merchant', async () => {
      const foreign = await service.issueByAdmin(foreignAdmin, foreignMerchantId, { email: email(), role: 'OWNER' });
      await expect(service.resendByAdmin(admin, foreignMerchantId, foreign.id)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.resendByAdmin(admin, merchantId, foreign.id)).rejects.toBeInstanceOf(NotFoundException);
      expect((await state(foreign.id))?.revokedAt).toBeNull();
    });

    it('is limited to persisted company administrators', async () => {
      const pending = await service.issueByAdmin(admin, merchantId, { email: email(), role: 'OWNER' });
      for (const role of ['OPERATIONS', 'ACCOUNTANT', 'WAREHOUSE'] as const) {
        await prisma.User.where({ id: admin.sub }).update({ role });
        try {
          await expect(service.resendByAdmin(admin, merchantId, pending.id)).rejects.toBeInstanceOf(ForbiddenException);
        } finally {
          await prisma.User.where({ id: admin.sub }).update({ role: 'COMPANY_ADMIN' });
        }
      }
      expect((await state(pending.id))?.revokedAt).toBeNull();
    });
  });

  it('allows only one of two concurrent owner acceptances', async () => {
    const first = await service.issueByAdmin(admin, merchantId, {
      email: email(),
      role: 'OWNER',
    });
    const second = await service.issueByAdmin(admin, merchantId, {
      email: email(),
      role: 'OWNER',
    });
    const [firstTerms, secondTerms] = [
      await agree(first.token),
      await agree(second.token),
    ];
    const results = await Promise.allSettled([
      service.accept({ token: first.token, name: 'Owner one', password, ...firstTerms }),
      service.accept({ token: second.token, name: 'Owner two', password, ...secondTerms }),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    const owners = await prisma.db.orm.public.MerchantMembership.where({
      companyId,
      merchantId,
      role: 'OWNER',
      status: 'ACTIVE',
    }).all();
    expect(owners).toHaveLength(1);
    const merchant = await prisma.db.orm.public.Merchant.where({
      id: merchantId,
    }).first();
    expect(merchant).toMatchObject({
      activationStatus: 'ACTIVE',
      agreementAcceptedById: owners[0].userId,
    });
    const accepted = await prisma.db.orm.public.MerchantAccessEvent.where({
      companyId,
      merchantId,
      action: 'AGREEMENT_ACCEPTED',
    }).all();
    expect(accepted).toHaveLength(1);
  });

  it('consumes a token atomically when the same acceptance races', async () => {
    const invitation = await service.issueByAdmin(admin, merchantId, {
      email: email(),
      role: 'EMPLOYEE',
    });
    const results = await Promise.allSettled([
      service.accept({
        token: invitation.token,
        name: 'Employee one',
        password,
      }),
      service.accept({
        token: invitation.token,
        name: 'Employee one',
        password,
      }),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      await prisma.db.orm.public.MerchantMembership.where({
        companyId,
        merchantId,
      }).all(),
    ).toHaveLength(1);
  });

  it('preserves an existing account password and verifies it before attaching', async () => {
    const storedPassword = await bcrypt.hash('ExistingPass1', 4);
    const existing = await prisma.User.create({
      email: email(),
      fullName: 'Existing identity',
      password: storedPassword,
      role: 'MERCHANT',
      companyId: null,
      isActive: true,
      isEmailVerified: true,
    });
    unattachedUsers.push(existing.id);
    const invitation = await service.issueByAdmin(admin, merchantId, {
      email: existing.email ?? '',
      role: 'OWNER',
    });
    await expect(
      service.accept({ token: invitation.token, password: 'AttackerPass1' }),
    ).rejects.toMatchObject({ status: 401 });
    await service.accept({
      token: invitation.token,
      password: 'ExistingPass1',
      ...(await agree(invitation.token)),
    });
    expect(await prisma.User.where({ id: existing.id }).first()).toMatchObject({
      password: storedPassword,
      companyId,
    });
  });

  it('rejects company staff and foreign merchant identifiers on invitation paths', async () => {
    await expect(
      service.issueByAdmin(admin, foreignMerchantId, {
        email: email(),
        role: 'OWNER',
      }),
    ).rejects.toMatchObject({ status: 404 });
    const invitation = await service.issueByAdmin(admin, merchantId, {
      email: email(),
      role: 'OWNER',
    });
    await expect(
      service.revoke(foreignAdmin, invitation.id, foreignMerchantId),
    ).rejects.toMatchObject({ status: 404 });
    await expect(service.resolve(admin)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('denies cross-company existing identity attachment and merchant reassignment', async () => {
    const owner = await activate();
    const foreignInvite = await service.issueByAdmin(
      foreignAdmin,
      foreignMerchantId,
      { email: owner.user.email ?? '', role: 'OWNER' },
    );
    await expect(
      service.accept({ token: foreignInvite.token, password }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const secondMerchant = await prisma.db.orm.public.Merchant.create({
      companyId,
      name: 'Second fixture merchant',
      contactName: 'Fixture contact',
      phone: '+970599000001',
      pickupAddress: 'Fixture second address',
      city: 'Fixture city',
      currency: 'ILS',
      deliveryFeeMinor: 1500n,
      returnFeeMinor: 0n,
      feePayer: 'MERCHANT',
    });
    const secondInvite = await service.issueByAdmin(admin, secondMerchant.id, {
      email: owner.user.email ?? '',
      role: 'OWNER',
    });
    await expect(
      service.accept({ token: secondInvite.token, password }),
    ).rejects.toMatchObject({ status: 409 });
    expect(await service.resolve(owner.actor)).toMatchObject({
      merchantId,
      companyId,
    });
  });

  it('denies attaching another company admin through a case-variant invitation', async () => {
    await prisma.User.where({ id: foreignAdmin.sub }).update({ password: await bcrypt.hash(password, 4) });
    const target = await prisma.User.where({ id: foreignAdmin.sub }).first();
    if (!target?.email) throw new Error('Missing foreign admin fixture');
    const invitation = await service.issueByAdmin(admin, merchantId, {
      email: ` ${target.email.toUpperCase()} `,
      role: 'OWNER',
    });
    expect(invitation.email).toBe(target.email);
    await expect(
      service.accept({ token: invitation.token, password }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(await prisma.User.where({ id: target.id }).first()).toMatchObject({
      companyId: target.companyId,
      role: 'COMPANY_ADMIN',
    });
    expect(
      await prisma.db.orm.public.MerchantMembership.where({ userId: target.id }).first(),
    ).toBeNull();
  });

  it('attaches a legacy mixed-case merchant identity without creating a duplicate', async () => {
    const legacyEmail = `Legacy-${randomUUID()}@Example.Invalid`;
    const legacy = await prisma.User.create({
      email: legacyEmail,
      fullName: 'Legacy identity',
      password: await bcrypt.hash('ExistingPass1', 4),
      role: 'MERCHANT',
      companyId: null,
      isActive: true,
      isEmailVerified: true,
    });
    unattachedUsers.push(legacy.id);
    const invitation = await service.issueByAdmin(admin, merchantId, {
      email: legacyEmail,
      role: 'OWNER',
    });
    expect(invitation.email).toBe(legacyEmail.toLowerCase());
    await expect(
      service.accept({ token: invitation.token, name: 'Imposter', password: 'AttackerPass1' }),
    ).rejects.toMatchObject({ status: 401 });
    await service.accept({
      token: invitation.token,
      password: 'ExistingPass1',
      ...(await agree(invitation.token)),
    });
    expect(await prisma.User.where({ id: legacy.id }).first()).toMatchObject({
      email: legacyEmail,
      companyId,
    });
    const sameIdentity = await prisma.db.runtime().query(
      prisma.db.raw.sql`SELECT count(*)::int AS n FROM users WHERE lower(email) = lower(${legacyEmail})`
        .returnsRow({ n: 'pg/int4@1' })
        .build(),
    );
    expect(sameIdentity[0].n).toBe(1);
  });

  it('separates employee financial grants and enforces revocation on the next request', async () => {
    const owner = await activate();
    const invitation = await service.issueByOwner(owner.actor, {
      email: email(),
      permissions: ['PARCEL_VIEW'],
    });
    const accepted = await service.accept({
      token: invitation.token,
      name: 'Employee',
      password,
    });
    const employee = await prisma.User.where({ email: accepted.email }).first();
    if (!employee) throw new Error('Employee identity not persisted');
    const actor = { sub: employee.id };
    const context = await service.resolve(actor, 'PARCEL_VIEW');
    await expect(service.resolve(actor, 'FINANCE_VIEW')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      service.resolve(actor, 'SETTLEMENT_REQUEST'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.issueByOwner(actor, { email: email() }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await service.updateEmployee(owner.actor, context.membershipId, {
      permissions: ['PARCEL_VIEW', 'FINANCE_VIEW'],
    });
    await expect(service.resolve(actor, 'FINANCE_VIEW')).resolves.toMatchObject(
      { owner: false },
    );
    await expect(
      service.resolve(actor, 'SETTLEMENT_REQUEST'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await service.updateEmployee(owner.actor, context.membershipId, {
      active: false,
    });
    await expect(service.resolve(actor, 'PARCEL_VIEW')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    const ownerContext = await service.resolve(owner.actor);
    await expect(
      service.updateEmployee(owner.actor, ownerContext.membershipId, {
        active: false,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const audit = await service.activity(owner.actor);
    expect(
      audit.items.some(
        (event) =>
          event.action === 'EMPLOYEE_UPDATED' &&
          event.actorId === owner.user.id,
      ),
    ).toBe(true);
  });

  describe('OD-13 merchant activation (BR-002, BR-093)', () => {
    const merchantRow = () =>
      prisma.db.orm.public.Merchant.where({ id: merchantId }).first();

    it('keeps a staff-created merchant PENDING and requires the agreement to activate', async () => {
      expect(await merchantRow()).toMatchObject({
        activationStatus: 'PENDING',
        legacyActivation: false,
        agreementAcceptedAt: null,
        agreementTerms: null,
      });
      const invitation = await service.issueByAdmin(admin, merchantId, {
        email: email(),
        role: 'OWNER',
      });
      const preview = await service.previewInvitation({ token: invitation.token });
      expect(preview).toMatchObject({
        role: 'OWNER',
        merchantName: 'Fixture merchant',
        activationStatus: 'PENDING',
        requiresAgreement: true,
        agreement: {
          currency: 'ILS',
          plan: null,
          deliveryFee: '15.00',
          returnFee: '5.00',
          serviceFee: '0.00',
          feePayer: 'MERCHANT',
          returnFeePolicy: 'ON_MERCHANT_HANDOFF',
        },
      });
      expect(JSON.stringify(preview)).not.toMatch(/tokenHash|password/);
      // Accepting the invitation without accepting the agreement activates nothing.
      await expect(
        service.accept({ token: invitation.token, name: 'Owner', password }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        service.accept({
          token: invitation.token,
          name: 'Owner',
          password,
          acceptAgreement: false,
          agreementRevision: preview.agreement?.merchantRevision,
        }),
      ).rejects.toMatchObject({ status: 400 });
      expect(await merchantRow()).toMatchObject({ activationStatus: 'PENDING' });
      expect(await prisma.User.where({ email: invitation.email }).first()).toBeNull();
    });

    it('activates on owner acceptance and stores the accepted terms snapshot', async () => {
      const before = await merchantRow();
      const { actor, user } = await activate();
      const after = await merchantRow();
      expect(after).toMatchObject({
        activationStatus: 'ACTIVE',
        legacyActivation: false,
        agreementAcceptedById: user.id,
        revision: (before?.revision ?? 0) + 1,
        agreementTerms: {
          merchantRevision: before?.revision,
          currency: 'ILS',
          deliveryFee: '15.00',
          returnFee: '5.00',
        },
      });
      expect(after?.agreementAcceptedAt).not.toBeNull();
      await expect(service.resolve(actor, 'PARCEL_VIEW')).resolves.toMatchObject({
        merchantId,
        owner: true,
      });
      const audit = await service.activity(actor);
      expect(audit.items.map((event) => event.action)).toContain('AGREEMENT_ACCEPTED');
    });

    it('rejects acceptance of terms that changed after they were shown', async () => {
      const invitation = await service.issueByAdmin(admin, merchantId, {
        email: email(),
        role: 'OWNER',
      });
      const shown = await agree(invitation.token);
      const current = await merchantRow();
      await prisma.db.orm.public.Merchant.where({ id: merchantId }).update({
        deliveryFeeMinor: 2500n,
        revision: (current?.revision ?? 0) + 1,
      });
      await expect(
        service.accept({ token: invitation.token, name: 'Owner', password, ...shown }),
      ).rejects.toMatchObject({ status: 409 });
      expect(await merchantRow()).toMatchObject({ activationStatus: 'PENDING' });
      const fresh = await agree(invitation.token);
      await service.accept({ token: invitation.token, name: 'Owner', password, ...fresh });
      expect(await merchantRow()).toMatchObject({
        activationStatus: 'ACTIVE',
        agreementTerms: { deliveryFee: '25.00' },
      });
    });

    it('does not let an employee acceptance activate a PENDING merchant', async () => {
      const invitation = await service.issueByAdmin(admin, merchantId, {
        email: email(),
        role: 'EMPLOYEE',
      });
      expect(await service.previewInvitation({ token: invitation.token })).toMatchObject({
        requiresAgreement: false,
        agreement: null,
      });
      const accepted = await service.accept({
        token: invitation.token,
        name: 'Early employee',
        password,
        acceptAgreement: true,
      });
      expect(await merchantRow()).toMatchObject({ activationStatus: 'PENDING' });
      const employee = await prisma.User.where({ email: accepted.email }).first();
      if (!employee) throw new Error('Employee identity not persisted');
      await expect(
        service.resolve({ sub: employee.id }, 'PARCEL_VIEW'),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('activates only the invited merchant of its own company (cross-tenant)', async () => {
      await activate();
      expect(
        await prisma.db.orm.public.Merchant.where({ id: foreignMerchantId }).first(),
      ).toMatchObject({ activationStatus: 'PENDING' });
      const foreignInvite = await service.issueByAdmin(foreignAdmin, foreignMerchantId, {
        email: email(),
        role: 'OWNER',
      });
      // A revision that was never shown for this merchant never activates it.
      await expect(
        service.accept({
          token: foreignInvite.token,
          name: 'Foreign owner',
          password,
          acceptAgreement: true,
          agreementRevision: 999,
        }),
      ).rejects.toMatchObject({ status: 409 });
      expect(
        await prisma.db.orm.public.Merchant.where({ id: foreignMerchantId }).first(),
      ).toMatchObject({ activationStatus: 'PENDING' });
      await expect(
        service.previewInvitation({ token: 'f'.repeat(64) }),
      ).rejects.toMatchObject({ status: 400 });
    });

    it('lets exactly one of a concurrent terms edit and acceptance win on the same revision', async () => {
      const invitation = await service.issueByAdmin(admin, merchantId, {
        email: email(),
        role: 'OWNER',
      });
      const shown = await agree(invitation.token);
      const revision = (await merchantRow())?.revision ?? 0;
      const [edit, accept] = await Promise.allSettled([
        prisma.db.transaction(async (tx) => {
          await tx.execute(
            prisma.db.raw
              .sql`SELECT "id" FROM "merchants" WHERE "id"=${merchantId} FOR UPDATE`
              .affectedCount()
              .build(),
          );
          const updated = await tx.orm.public.Merchant.where({
            id: merchantId,
            revision,
          }).update({ deliveryFeeMinor: 9900n, revision: revision + 1 });
          if (!updated) throw new Error('stale revision');
        }),
        service.accept({ token: invitation.token, name: 'Owner', password, ...shown }),
      ]);
      const row = await merchantRow();
      if (accept.status === 'fulfilled') {
        // Acceptance won: the edit lost its revision; the snapshot has the shown fee.
        expect(edit.status).toBe('rejected');
        expect(row).toMatchObject({
          activationStatus: 'ACTIVE',
          agreementTerms: { deliveryFee: '15.00' },
        });
      } else {
        expect(edit.status).toBe('fulfilled');
        expect(row).toMatchObject({ activationStatus: 'PENDING' });
      }
    });
  });

  it('enforces tenant-matching merchant membership foreign keys in PostgreSQL', async () => {
    await expect(
      prisma.db.orm.public.MerchantMembership.create({
        userId: admin.sub,
        companyId,
        merchantId: foreignMerchantId,
        role: 'EMPLOYEE',
        status: 'ACTIVE',
        permissions: [],
      }),
    ).rejects.toMatchObject({ sqlState: '23503' });
  });
});

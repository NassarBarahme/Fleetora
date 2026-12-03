import { Temporal } from 'temporal-polyfill';
import type { PrismaService } from '../prisma/prisma.service.js';

type InvitationTransaction = Parameters<
  Parameters<PrismaService['db']['transaction']>[0]
>[0];

/** Why pending invitations were revoked without a manual revoke action. */
export type InvitationRevocationReason =
  | 'COMPANY_SUSPENDED' // OD-84
  | 'ISSUER_DEACTIVATED'; // OD-85

/**
 * OD-84 / OD-85: revokes every pending (not accepted, not revoked, not
 * expired) staff, driver and merchant invitation of a company — or only those
 * one user issued — and records each revocation in its type's existing
 * access-event log. The caller must hold the company row lock: every
 * invitation acceptance takes that lock first, so none can interleave.
 */
export async function revokePendingInvitations(
  tx: InvitationTransaction,
  input: {
    companyId: string;
    actorId: string;
    reason: InvitationRevocationReason;
    issuedById?: string;
  },
) {
  const { companyId, actorId, reason, issuedById } = input;
  const orm = tx.orm.public;
  const now = Temporal.Now.instant();
  const issuer = issuedById ? { issuedById } : {};

  const staff = await orm.StaffInvitation.where({ companyId, ...issuer })
    .where((i) => i.acceptedAt.isNull())
    .where((i) => i.revokedAt.isNull())
    .where((i) => i.expiresAt.gt(now))
    .select('id', 'role')
    .all();
  for (const invitation of staff) {
    await orm.StaffInvitation.where({ id: invitation.id, companyId }).update({
      revokedAt: now,
      revokedById: actorId,
    });
    await orm.StaffAccessEvent.create({
      companyId,
      actorId,
      subjectId: invitation.id,
      action: 'STAFF_INVITATION_REVOKED',
      details: { invitationId: invitation.id, role: invitation.role, reason },
    });
  }

  const drivers = await orm.DriverInvitation.where({ companyId, ...issuer })
    .where((i) => i.acceptedAt.isNull())
    .where((i) => i.revokedAt.isNull())
    .where((i) => i.expiresAt.gt(now))
    .select('id', 'workerId')
    .all();
  for (const invitation of drivers) {
    await orm.DriverInvitation.where({ id: invitation.id, companyId }).update({
      revokedAt: now,
    });
    await orm.DriverAccessEvent.create({
      companyId,
      workerId: invitation.workerId,
      actorId,
      action: 'DRIVER_INVITATION_REVOKED',
      details: { invitationId: invitation.id, reason },
    });
  }

  const merchants = await orm.MerchantInvitation.where({ companyId, ...issuer })
    .where((i) => i.acceptedAt.isNull())
    .where((i) => i.revokedAt.isNull())
    .where((i) => i.expiresAt.gt(now))
    .select('id', 'merchantId')
    .all();
  for (const invitation of merchants) {
    await orm.MerchantInvitation.where({ id: invitation.id, companyId }).update(
      { revokedAt: now },
    );
    await orm.MerchantAccessEvent.create({
      companyId,
      merchantId: invitation.merchantId,
      actorId,
      action: 'INVITATION_REVOKED',
      details: { invitationId: invitation.id, reason },
    });
  }

  return {
    staff: staff.length,
    drivers: drivers.length,
    merchants: merchants.length,
  };
}

import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import {
  businessDate,
  businessDayStart,
} from '../../common/business-time.js';
import { amount } from '../parcels/parcel-domain.js';
import type { ParcelTransaction } from '../parcels/parcel-store.js';
import {
  MerchantPricingRepository,
  type MerchantVersion,
} from './merchant-pricing.repository.js';

/** Phase 4 (OD-101): an unanswered proposal expires 14 days after it was proposed. */
export const PROPOSAL_LIFETIME = Temporal.Duration.from({ hours: 14 * 24 });
export const OPEN_STATUSES = ['DRAFT', 'PENDING_MERCHANT', 'SCHEDULED'] as const;
export const PRICING_CLOCK = Symbol('PRICING_CLOCK');
export type PricingClock = () => Temporal.Instant;

export type VersionTerms = {
  planId: string;
  planVersionId: string;
  discountMinor: bigint;
  returnFeeMinor: bigint;
  returnFeePolicy: string;
  failureFeeMinor: bigint;
  effectiveOn: string | null;
  note: string | null;
};
type Actor = { kind: 'COMPANY' | 'MERCHANT'; id: string } | { kind: 'SYSTEM' };
export type VersionAction =
  | 'DRAFTED'
  | 'DRAFT_EDITED'
  | 'PROPOSED'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'WITHDRAWN'
  | 'EXPIRED'
  | 'SCHEDULED'
  | 'ACTIVATED'
  | 'SUPERSEDED';

/**
 * The merchant pricing version lifecycle (OD-100, OD-101, OD-104, OD-108). Every method runs
 * inside a caller transaction that holds the company lock; state changes are conditional on
 * the expected status and revision, so concurrent requests cannot both succeed.
 */
@Injectable()
export class MerchantPricingVersions {
  private readonly clock: PricingClock;
  constructor(
    @Inject(MerchantPricingRepository)
    private readonly repository: MerchantPricingRepository,
    @Optional() @Inject(PRICING_CLOCK) clock?: PricingClock,
  ) {
    this.clock = clock ?? (() => Temporal.Now.instant());
  }
  now() {
    return this.clock();
  }
  today() {
    return businessDate(this.now());
  }

  async event(
    tx: ParcelTransaction,
    version: Pick<MerchantVersion, 'id' | 'companyId' | 'merchantId' | 'status' | 'revision'>,
    action: VersionAction,
    actor: Actor,
    details: Record<string, string | null> = {},
  ) {
    await tx.orm.public.MerchantPricingEvent.create({
      companyId: version.companyId,
      merchantId: version.merchantId,
      versionId: version.id,
      action,
      actorKind: actor.kind,
      actorId: actor.kind === 'SYSTEM' ? null : actor.id,
      details: { status: version.status, revision: String(version.revision), ...details },
    });
  }

  /** Marks unanswered proposals whose 14 days have passed as EXPIRED (audited). */
  async expireDue(tx: ParcelTransaction, companyId: string, merchantId?: string) {
    const now = this.now();
    const due = await tx.orm.public.MerchantPricingVersion.where({
      companyId,
      status: 'PENDING_MERCHANT',
      ...(merchantId ? { merchantId } : {}),
    }).all();
    for (const version of due) {
      if (!version.expiresAt || Temporal.Instant.compare(version.expiresAt, now) > 0) continue;
      const expired = await tx.orm.public.MerchantPricingVersion.where({
        companyId,
        id: version.id,
        status: 'PENDING_MERCHANT',
        revision: version.revision,
      }).update({ status: 'EXPIRED', revision: version.revision + 1 });
      if (expired)
        await this.event(tx, expired, 'EXPIRED', { kind: 'SYSTEM' }, {
          expiresAt: version.expiresAt.toString(),
        });
    }
  }

  /**
   * Puts a SCHEDULED version whose effective instant has arrived into force: it becomes
   * ACTIVE and the previous ACTIVE version is SUPERSEDED at that instant.
   */
  async activateDue(tx: ParcelTransaction, companyId: string, merchantId: string) {
    const now = this.now();
    const scheduled = await tx.orm.public.MerchantPricingVersion.where({
      companyId,
      merchantId,
      status: 'SCHEDULED',
    }).first();
    if (!scheduled || Temporal.Instant.compare(scheduled.effectiveFrom, now) > 0) return;
    await this.putInForce(tx, scheduled, scheduled.effectiveFrom);
  }

  /** Supersedes the ACTIVE version and activates `next` from `at` (callers checked state). */
  async putInForce(tx: ParcelTransaction, next: MerchantVersion, at: Temporal.Instant) {
    const current = await this.repository.activeMerchantVersion(tx, next.companyId, next.merchantId);
    if (current && current.id !== next.id) {
      const superseded = await tx.orm.public.MerchantPricingVersion.where({
        companyId: current.companyId,
        id: current.id,
        status: 'ACTIVE',
        revision: current.revision,
      }).update({ status: 'SUPERSEDED', supersededAt: at, revision: current.revision + 1 });
      if (!superseded) throw new ConflictException('Merchant pricing changed; reload before retrying');
      await this.event(tx, superseded, 'SUPERSEDED', { kind: 'SYSTEM' }, { by: next.id });
    }
    const activated = await tx.orm.public.MerchantPricingVersion.where({
      companyId: next.companyId,
      id: next.id,
      status: next.status,
      revision: next.revision,
    }).update({ status: 'ACTIVE', effectiveFrom: at, activatedAt: this.now(), revision: next.revision + 1 });
    if (!activated) throw new ConflictException('Merchant pricing changed; reload before retrying');
    // The merchant record mirrors the plan and discount in force for older readers.
    await tx.orm.public.Merchant.where({ companyId: next.companyId, id: next.merchantId }).update({
      planId: activated.planId,
      pricingDiscountMinor: activated.discountMinor,
    });
    await this.event(tx, activated, 'ACTIVATED', { kind: 'SYSTEM' }, { effectiveFrom: at.toString() });
    return activated;
  }

  /** The version in force now; SCHEDULED versions whose time has come are activated first. */
  async inForce(tx: ParcelTransaction, companyId: string, merchantId: string) {
    await this.activateDue(tx, companyId, merchantId);
    return this.repository.activeMerchantVersion(tx, companyId, merchantId);
  }

  /** The version that was in force at a past instant (parcels priced before PR-3). */
  async inForceAt(tx: ParcelTransaction, companyId: string, merchantId: string, at: Temporal.Instant) {
    const rows = await tx.orm.public.MerchantPricingVersion.where({ companyId, merchantId })
      .where((row) => row.status.in(['ACTIVE', 'SUPERSEDED']))
      .orderBy((row) => row.effectiveFrom.desc())
      .all();
    return (
      rows.find(
        (row) =>
          Temporal.Instant.compare(row.effectiveFrom, at) <= 0 &&
          (!row.supersededAt || Temporal.Instant.compare(row.supersededAt, at) > 0),
      ) ??
      // Versions created by the PR-2 baseline start after parcels that were priced with
      // the same terms; the earliest version is the one those parcels used.
      rows.at(-1) ??
      null
    );
  }

  async openChange(tx: ParcelTransaction, companyId: string, merchantId: string) {
    await this.expireDue(tx, companyId, merchantId);
    return tx.orm.public.MerchantPricingVersion.where({ companyId, merchantId })
      .where((row) => row.status.in([...OPEN_STATUSES]))
      .first();
  }

  assertEffectiveOn(effectiveOn: string) {
    let start: Temporal.Instant;
    try {
      start = businessDayStart(effectiveOn);
    } catch {
      throw new BadRequestException('Invalid effective date');
    }
    if (effectiveOn < this.today())
      throw new BadRequestException('The effective date cannot be in the past');
    return start;
  }

  private async nextSequence(tx: ParcelTransaction, companyId: string, merchantId: string) {
    const latest = await tx.orm.public.MerchantPricingVersion.where({ companyId, merchantId })
      .orderBy((row) => row.sequence.desc())
      .first();
    return (latest?.sequence ?? 0) + 1;
  }

  /** A company draft or submitted proposal (OD-100: the Company Admin's proposal is the company approval). */
  async propose(
    tx: ParcelTransaction,
    companyId: string,
    merchantId: string,
    terms: VersionTerms & { effectiveOn: string },
    actorId: string,
    submit: boolean,
    batchId: string | null = null,
  ) {
    this.assertEffectiveOn(terms.effectiveOn);
    if (await this.openChange(tx, companyId, merchantId))
      throw new ConflictException('The merchant already has an open pricing change');
    const now = this.now();
    const created = await tx.orm.public.MerchantPricingVersion.create({
      companyId,
      merchantId,
      sequence: await this.nextSequence(tx, companyId, merchantId),
      ...terms,
      effectiveFrom: businessDayStart(terms.effectiveOn),
      status: submit ? 'PENDING_MERCHANT' : 'DRAFT',
      batchId,
      createdById: actorId,
      ...(submit ? { proposedAt: now, proposedById: actorId, expiresAt: now.add(PROPOSAL_LIFETIME) } : {}),
    });
    await this.event(tx, created, submit ? 'PROPOSED' : 'DRAFTED', { kind: 'COMPANY', id: actorId }, {
      effectiveOn: terms.effectiveOn,
      planVersionId: terms.planVersionId,
      ...(batchId ? { batchId } : {}),
    });
    return created;
  }

  /** OD-104: the terms a PENDING merchant accepts with its invitation and agreement. */
  async proposeInitial(
    tx: ParcelTransaction,
    companyId: string,
    merchantId: string,
    terms: VersionTerms,
    actorId: string,
  ) {
    const open = await this.openChange(tx, companyId, merchantId);
    if (open && !open.initial)
      throw new ConflictException('The merchant already has an open pricing change');
    if (open) await this.withdraw(tx, open, open.revision, actorId);
    const created = await tx.orm.public.MerchantPricingVersion.create({
      companyId,
      merchantId,
      sequence: await this.nextSequence(tx, companyId, merchantId),
      ...terms,
      effectiveOn: null,
      effectiveFrom: this.now(),
      status: 'PENDING_MERCHANT',
      initial: true,
      createdById: actorId,
      proposedAt: this.now(),
      proposedById: actorId,
    });
    await this.event(tx, created, 'PROPOSED', { kind: 'COMPANY', id: actorId }, {
      initial: 'true',
      planVersionId: terms.planVersionId,
    });
    return created;
  }

  async editDraft(tx: ParcelTransaction, version: MerchantVersion, revision: number, terms: VersionTerms & { effectiveOn: string }, actorId: string) {
    if (version.status !== 'DRAFT') throw new ConflictException('Only a draft can be edited');
    this.assertEffectiveOn(terms.effectiveOn);
    const updated = await tx.orm.public.MerchantPricingVersion.where({
      companyId: version.companyId,
      id: version.id,
      status: 'DRAFT',
      revision,
    }).update({ ...terms, effectiveFrom: businessDayStart(terms.effectiveOn), revision: revision + 1 });
    if (!updated) throw new ConflictException('Record changed. Reload before retrying');
    await this.event(tx, updated, 'DRAFT_EDITED', { kind: 'COMPANY', id: actorId }, { effectiveOn: terms.effectiveOn });
    return updated;
  }

  async submit(tx: ParcelTransaction, version: MerchantVersion, revision: number, actorId: string) {
    if (version.status !== 'DRAFT') throw new ConflictException('Only a draft can be proposed');
    if (!version.effectiveOn) throw new BadRequestException('An effective date is required');
    this.assertEffectiveOn(version.effectiveOn);
    const now = this.now();
    const updated = await tx.orm.public.MerchantPricingVersion.where({
      companyId: version.companyId,
      id: version.id,
      status: 'DRAFT',
      revision,
    }).update({
      status: 'PENDING_MERCHANT',
      proposedAt: now,
      proposedById: actorId,
      expiresAt: now.add(PROPOSAL_LIFETIME),
      revision: revision + 1,
    });
    if (!updated) throw new ConflictException('Record changed. Reload before retrying');
    await this.event(tx, updated, 'PROPOSED', { kind: 'COMPANY', id: actorId }, { effectiveOn: version.effectiveOn });
    return updated;
  }

  async withdraw(tx: ParcelTransaction, version: MerchantVersion, revision: number, actorId: string) {
    if (version.status !== 'DRAFT' && version.status !== 'PENDING_MERCHANT')
      throw new ConflictException('Only a draft or an unanswered proposal can be withdrawn');
    const updated = await tx.orm.public.MerchantPricingVersion.where({
      companyId: version.companyId,
      id: version.id,
      status: version.status,
      revision,
    }).update({ status: 'WITHDRAWN', withdrawnAt: this.now(), withdrawnById: actorId, revision: revision + 1 });
    if (!updated) throw new ConflictException('Record changed. Reload before retrying');
    await this.event(tx, updated, 'WITHDRAWN', { kind: 'COMPANY', id: actorId });
    return updated;
  }

  /**
   * Merchant owner response (OD-100/OD-101). Accepted versions take effect at 00:00
   * Asia/Hebron on their effective date, or at acceptance when that is later; never earlier.
   */
  async respond(
    tx: ParcelTransaction,
    companyId: string,
    merchantId: string,
    versionId: string,
    revision: number,
    userId: string,
    decision: 'ACCEPT' | 'REJECT',
    reason: string | null = null,
  ) {
    await this.expireDue(tx, companyId, merchantId);
    const version = await tx.orm.public.MerchantPricingVersion.where({ companyId, merchantId, id: versionId }).first();
    if (!version) throw new NotFoundException('Pricing proposal not found');
    if (version.status === 'EXPIRED') throw new ConflictException('This pricing proposal has expired');
    if (version.status !== 'PENDING_MERCHANT' || version.initial)
      throw new ConflictException('This pricing proposal is no longer open');
    if (version.revision !== revision) throw new ConflictException('Record changed. Reload before retrying');
    const now = this.now();
    const actor: Actor = { kind: 'MERCHANT', id: userId };
    if (decision === 'REJECT') {
      const rejected = await tx.orm.public.MerchantPricingVersion.where({ companyId, id: versionId, status: 'PENDING_MERCHANT', revision }).update({
        status: 'REJECTED',
        respondedAt: now,
        respondedById: userId,
        rejectionReason: reason,
        revision: revision + 1,
      });
      if (!rejected) throw new ConflictException('Record changed. Reload before retrying');
      await this.event(tx, rejected, 'REJECTED', actor, { reason });
      return rejected;
    }
    if (!version.effectiveOn) throw new ConflictException('This pricing proposal has no effective date');
    const start = businessDayStart(version.effectiveOn);
    const effective = Temporal.Instant.compare(start, now) > 0 ? start : now;
    const accepted = await tx.orm.public.MerchantPricingVersion.where({ companyId, id: versionId, status: 'PENDING_MERCHANT', revision }).update({
      status: 'SCHEDULED',
      respondedAt: now,
      respondedById: userId,
      effectiveFrom: effective,
      revision: revision + 1,
    });
    if (!accepted) throw new ConflictException('Record changed. Reload before retrying');
    await this.event(tx, accepted, 'ACCEPTED', actor, { effectiveFrom: effective.toString() });
    if (Temporal.Instant.compare(effective, now) <= 0) return this.putInForce(tx, accepted, effective);
    await this.event(tx, accepted, 'SCHEDULED', { kind: 'SYSTEM' }, { effectiveFrom: effective.toString() });
    return accepted;
  }

  /** OD-104/OD-13: invitation and agreement acceptance approves the initial version. */
  async acceptInitial(tx: ParcelTransaction, companyId: string, merchantId: string, userId: string) {
    const initial = await tx.orm.public.MerchantPricingVersion.where({
      companyId,
      merchantId,
      status: 'PENDING_MERCHANT',
      initial: true,
    }).first();
    if (!initial) return null;
    const now = this.now();
    const accepted = await tx.orm.public.MerchantPricingVersion.where({
      companyId,
      id: initial.id,
      status: 'PENDING_MERCHANT',
      revision: initial.revision,
    }).update({ status: 'SCHEDULED', respondedAt: now, respondedById: userId, effectiveFrom: now, revision: initial.revision + 1 });
    if (!accepted) throw new ConflictException('The merchant agreement changed; review it again before accepting');
    await this.event(tx, accepted, 'ACCEPTED', { kind: 'MERCHANT', id: userId }, { initial: 'true' });
    return this.putInForce(tx, accepted, now);
  }

  /** OD-108: one proposal per merchant on the plan; merchants who do not accept stay put. */
  async proposeForPlanVersion(
    tx: ParcelTransaction,
    companyId: string,
    planId: string,
    planVersionId: string,
    effectiveOn: string,
    note: string | null,
    actorId: string,
  ) {
    this.assertEffectiveOn(effectiveOn);
    const batchId = randomUUID();
    const current = await tx.orm.public.MerchantPricingVersion.where({ companyId, planId, status: 'ACTIVE' })
      .orderBy((row) => row.merchantId.asc())
      .all();
    const proposed: string[] = [];
    const skipped: { merchantId: string; reason: 'ALREADY_ON_VERSION' | 'OPEN_CHANGE' }[] = [];
    for (const version of current) {
      if (version.planVersionId === planVersionId) {
        skipped.push({ merchantId: version.merchantId, reason: 'ALREADY_ON_VERSION' });
        continue;
      }
      if (await this.openChange(tx, companyId, version.merchantId)) {
        skipped.push({ merchantId: version.merchantId, reason: 'OPEN_CHANGE' });
        continue;
      }
      if (version.returnFeeMinor === null || version.returnFeePolicy === null || version.failureFeeMinor === null)
        throw new ConflictException('Merchant pricing terms are incomplete');
      await this.propose(
        tx,
        companyId,
        version.merchantId,
        {
          planId,
          planVersionId,
          discountMinor: version.discountMinor,
          returnFeeMinor: version.returnFeeMinor,
          returnFeePolicy: version.returnFeePolicy,
          failureFeeMinor: version.failureFeeMinor,
          effectiveOn,
          note,
        },
        actorId,
        true,
        batchId,
      );
      proposed.push(version.merchantId);
    }
    return { batchId, proposed, skipped };
  }
}

export function versionTermsWire(version: MerchantVersion, currency: string) {
  return {
    id: version.id,
    merchantId: version.merchantId,
    sequence: version.sequence,
    status: version.status,
    revision: version.revision,
    initial: version.initial,
    legacy: version.legacyBaseline || version.legacyAssignment,
    planId: version.planId,
    planVersionId: version.planVersionId,
    discount: amount(version.discountMinor, currency),
    returnFee: version.returnFeeMinor === null ? null : amount(version.returnFeeMinor, currency),
    returnFeePolicy: version.returnFeePolicy,
    failureFee: version.failureFeeMinor === null ? null : amount(version.failureFeeMinor, currency),
    effectiveOn: version.effectiveOn,
    effectiveFrom: version.effectiveFrom.toString(),
    note: version.note,
    proposedAt: version.proposedAt?.toString() ?? null,
    expiresAt: version.expiresAt?.toString() ?? null,
    respondedAt: version.respondedAt?.toString() ?? null,
    rejectionReason: version.rejectionReason,
    withdrawnAt: version.withdrawnAt?.toString() ?? null,
    activatedAt: version.activatedAt?.toString() ?? null,
    supersededAt: version.supersededAt?.toString() ?? null,
    batchId: version.batchId,
  };
}

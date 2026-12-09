import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Temporal } from 'temporal-polyfill';
import { PrismaService } from '../prisma/prisma.service.js';
import { PlatformRepository } from '../platform/platform.repository.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { amount } from '../parcels/parcel-domain.js';
import { LEGACY_PLAN_KEY } from './platform-plan-policy.js';
import {
  LIMIT_KEYS,
  assertAssignmentEnd,
  assertExceptionEnd,
  assertRaises,
  effectiveLimits,
  exceptionState,
  optionalDate,
  paymentMinor,
  paymentPeriod,
  subscriptionToday,
  systemAssignment,
  type LimitKey,
  type Limits,
} from './subscription-policy.js';
import { readGraceDays, subscriptionStatus } from './subscription-phase.js';

type Transaction = Parameters<Parameters<PrismaService['db']['transaction']>[0]>[0];
type Orm = PrismaService['db']['orm']['public'];
type Version = NonNullable<Awaited<ReturnType<Orm['PlatformPlanVersion']['first']>>>;
/** Bounded history lists; a company accumulates few subscription records. */
const HISTORY_LIMIT = 200;

export type AssignInput = { planId: string; endsOn?: string | null; reason: string; expectedSequence: number };
export type ExceptionInput = { limitKey: string; value: number | null; reason: string; endsOn?: string | null };
export type PaymentInput = { periodFrom: string; periodTo: string; amount: string; currency: string; note?: string | null };

function limitsOf(version: Version): Limits {
  return {
    maxDrivers: version.maxDrivers,
    maxStaffUsers: version.maxStaffUsers,
    maxMerchants: version.maxMerchants,
    maxParcelsPerMonth: version.maxParcelsPerMonth,
  };
}
const versionLabel = (version: Version | undefined) =>
  version ? { nameAr: version.nameAr, nameEn: version.nameEn, version: version.version } : null;
const iso = (value: Temporal.Instant | null | undefined) => (value ? value.toString() : null);

/**
 * OD-17/OD-18/OD-62..OD-68: SUPER_ADMIN-only (OD-55) plan assignment, limit exceptions and
 * manual payment records per company. Every write locks the company row, checks the editor's
 * revision, and is audited in CompanyAccessEvent in the same transaction.
 */
@Injectable()
export class CompanySubscriptionRepository {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PlatformRepository) private readonly platform: PlatformRepository,
  ) {}

  private write<T>(actor: TokenPayload, companyId: string, operation: (tx: Transaction) => Promise<T>) {
    return this.prisma.db.transaction(async (tx) => {
      await this.platform.identity(actor, tx);
      await tx.execute(
        this.prisma.db.raw.sql`SELECT "id" FROM "companies" WHERE "id"=${companyId} FOR UPDATE`.affectedCount().build(),
      );
      const company = await tx.orm.public.Company.where({ id: companyId }).first();
      if (!company) throw new NotFoundException('Company not found');
      return operation(tx);
    });
  }
  private async audit(
    tx: Transaction,
    actor: TokenPayload,
    companyId: string,
    action: 'PLAN_ASSIGNED' | 'LIMIT_EXCEPTION_ADDED' | 'LIMIT_EXCEPTION_REMOVED' | 'PAYMENT_RECORDED' | 'PAYMENT_VOIDED',
    details: Record<string, string | number | boolean | null>,
  ) {
    await tx.orm.public.CompanyAccessEvent.create({ companyId, actorId: actor.sub, action, details });
  }

  private async view(orm: Orm, companyId: string) {
    const company = await orm.Company.where({ id: companyId }).first();
    if (!company) throw new NotFoundException('Company not found');
    const today = subscriptionToday();
    const [assignments, exceptions, payments] = await Promise.all([
      orm.CompanyPlanAssignment.where({ companyId }).orderBy((a) => a.sequence.desc()).limit(HISTORY_LIMIT).all(),
      orm.CompanyLimitException.where({ companyId }).orderBy([(e) => e.createdAt.desc(), (e) => e.sequence.desc()]).limit(HISTORY_LIMIT).all(),
      orm.CompanyPayment.where({ companyId }).orderBy([(p) => p.createdAt.desc(), (p) => p.sequence.desc()]).limit(HISTORY_LIMIT).all(),
    ]);
    const versionIds = [
      ...new Set([
        ...(company.platformPlanVersionId ? [company.platformPlanVersionId] : []),
        ...assignments.flatMap((a) => [a.planVersionId, ...(a.previousVersionId ? [a.previousVersionId] : [])]),
      ]),
    ];
    const versions = versionIds.length ? await orm.PlatformPlanVersion.where((v) => v.id.in(versionIds)).all() : [];
    const byVersion = new Map(versions.map((v) => [v.id, v]));
    const current = company.platformPlanVersionId ? byVersion.get(company.platformPlanVersionId) : undefined;
    const plan = current ? await orm.PlatformPlan.where({ id: current.planId }).first() : null;
    const actorIds = [
      ...new Set([
        ...assignments.flatMap((a) => (a.actorId ? [a.actorId] : [])),
        ...exceptions.flatMap((e) => [e.createdById, ...(e.removedById ? [e.removedById] : [])]),
        ...payments.flatMap((p) => [p.recordedById, ...(p.voidedById ? [p.voidedById] : [])]),
      ]),
    ];
    const people = actorIds.length ? await orm.User.where((u) => u.id.in(actorIds)).all() : [];
    const nameOf = (id: string | null) => (id ? (people.find((u) => u.id === id)?.fullName ?? null) : null);
    const latest = assignments[0];
    // OD-95/OD-99: the phase after the end date, with the platform grace length.
    const phase = latest ? subscriptionStatus(latest.endsOn, await readGraceDays(orm), today) : null;
    const planLimits = current ? limitsOf(current) : null;
    return {
      companyId,
      currency: company.currency,
      today,
      current: current && plan && latest
        ? {
            sequence: latest.sequence,
            planId: plan.id,
            versionId: current.id,
            nameAr: current.nameAr,
            nameEn: current.nameEn,
            version: current.version,
            legacy: plan.systemKey === LEGACY_PLAN_KEY,
            planStatus: plan.status,
            startsOn: latest.startsOn,
            endsOn: latest.endsOn,
            // OD-62: the subscription expiry is the assignment end date; OD-95: grace and read-only follow it.
            ended: latest.endsOn !== null && latest.endsOn < today,
            phase: phase?.phase ?? 'ACTIVE',
            graceEndsOn: phase?.graceEndsOn ?? null,
            readOnlySince: phase?.readOnlySince ?? null,
          }
        : null,
      limits: planLimits ? { plan: planLimits, effective: effectiveLimits(planLimits, exceptions, today) } : null,
      assignments: assignments.map((a) => ({
        id: a.id,
        sequence: a.sequence,
        from: versionLabel(a.previousVersionId ? byVersion.get(a.previousVersionId) : undefined),
        to: versionLabel(byVersion.get(a.planVersionId)),
        startsOn: a.startsOn,
        endsOn: a.endsOn,
        reason: a.reason,
        actorName: nameOf(a.actorId),
        system: systemAssignment(a.actorId),
        createdAt: a.createdAt.toString(),
      })),
      exceptions: exceptions.map((e) => ({
        id: e.id,
        limitKey: e.limitKey,
        value: e.value,
        reason: e.reason,
        endsOn: e.endsOn,
        state: exceptionState(e, today),
        revision: e.revision,
        createdByName: nameOf(e.createdById),
        createdAt: e.createdAt.toString(),
        removedAt: iso(e.removedAt),
        removedByName: nameOf(e.removedById),
      })),
      payments: payments.map((p) => ({
        id: p.id,
        periodFrom: p.periodFrom,
        periodTo: p.periodTo,
        amount: amount(p.amountMinor, p.currency),
        currency: p.currency,
        note: p.note,
        revision: p.revision,
        recordedByName: nameOf(p.recordedById),
        createdAt: p.createdAt.toString(),
        voidedAt: iso(p.voidedAt),
        voidedByName: nameOf(p.voidedById),
        voidReason: p.voidReason,
      })),
    };
  }

  async read(actor: TokenPayload, companyId: string) {
    await this.platform.identity(actor);
    return this.view(this.prisma.db.orm.public, companyId);
  }

  /** OD-62/OD-64/OD-65/OD-68: the plan's current version, from today, in any company state. */
  async assign(actor: TokenPayload, companyId: string, input: AssignInput) {
    return this.write(actor, companyId, async (tx) => {
      const orm = tx.orm.public;
      const latest = (await orm.CompanyPlanAssignment.where({ companyId }).orderBy((a) => a.sequence.desc()).limit(1).all())[0];
      if (!latest || latest.sequence !== input.expectedSequence)
        throw new ConflictException('Subscription changed; reload and try again');
      // A shared row lock serializes with catalogue archive/edit, which lock the plan for update.
      await tx.execute(
        this.prisma.db.raw.sql`SELECT "id" FROM "platform_plans" WHERE "id"=${input.planId} FOR SHARE`.affectedCount().build(),
      );
      const plan = await orm.PlatformPlan.where({ id: input.planId }).first();
      if (!plan) throw new NotFoundException('Plan not found');
      if (plan.status !== 'ACTIVE') throw new ConflictException('Archived plans cannot be assigned');
      const version = await orm.PlatformPlanVersion.where({ planId: plan.id, version: plan.currentVersion }).first();
      if (!version) throw new NotFoundException('Plan not found');
      const today = subscriptionToday();
      const endsOn = optionalDate(input.endsOn);
      assertAssignmentEnd(endsOn, plan.systemKey === LEGACY_PLAN_KEY, today);
      const company = await orm.Company.where({ id: companyId }).first();
      await orm.CompanyPlanAssignment.create({
        companyId,
        sequence: latest.sequence + 1,
        planVersionId: version.id,
        previousVersionId: company?.platformPlanVersionId ?? null,
        startsOn: today,
        endsOn,
        reason: input.reason,
        actorId: actor.sub,
      });
      // The link always equals the latest assignment (same transaction).
      await orm.Company.where({ id: companyId }).update({ platformPlanVersionId: version.id });
      await this.audit(tx, actor, companyId, 'PLAN_ASSIGNED', {
        sequence: latest.sequence + 1,
        fromVersionId: company?.platformPlanVersionId ?? null,
        toVersionId: version.id,
        startsOn: today,
        endsOn,
      });
      return this.view(orm, companyId);
    });
  }

  /** BR-050/OD-66: raise one limit; at most one open exception per limit. */
  async addException(actor: TokenPayload, companyId: string, input: ExceptionInput) {
    return this.write(actor, companyId, async (tx) => {
      const orm = tx.orm.public;
      const key = input.limitKey as LimitKey;
      if (!(LIMIT_KEYS as readonly string[]).includes(key)) throw new NotFoundException('Limit not found');
      const company = await orm.Company.where({ id: companyId }).first();
      const version = company?.platformPlanVersionId
        ? await orm.PlatformPlanVersion.where({ id: company.platformPlanVersionId }).first()
        : null;
      if (!version) throw new ConflictException('Company has no plan');
      assertRaises(limitsOf(version)[key], input.value);
      const endsOn = optionalDate(input.endsOn);
      assertExceptionEnd(endsOn, subscriptionToday());
      const open = await orm.CompanyLimitException.where({ companyId, limitKey: key })
        .where((e) => e.removedAt.isNull())
        .first();
      if (open) throw new ConflictException('An exception for this limit already exists');
      const created = await orm.CompanyLimitException.create({
        companyId,
        limitKey: key,
        value: input.value,
        reason: input.reason,
        endsOn,
        createdById: actor.sub,
        revision: 1,
      });
      await this.audit(tx, actor, companyId, 'LIMIT_EXCEPTION_ADDED', {
        exceptionId: created.id, limitKey: key, value: input.value, endsOn,
      });
      const view = await this.view(orm, companyId);
      return { ...view, exception: view.exceptions.find((e) => e.id === created.id) };
    });
  }

  async removeException(actor: TokenPayload, companyId: string, id: string, revision: number) {
    return this.write(actor, companyId, async (tx) => {
      const orm = tx.orm.public;
      const exception = await orm.CompanyLimitException.where({ id, companyId }).first();
      if (!exception) throw new NotFoundException('Exception not found');
      if (exception.removedAt) throw new ConflictException('Exception already removed');
      if (exception.revision !== revision) throw new ConflictException('Exception changed; reload and try again');
      await orm.CompanyLimitException.where({ id, companyId, revision }).update({
        removedAt: Temporal.Now.instant(),
        removedById: actor.sub,
        revision: revision + 1,
      });
      await this.audit(tx, actor, companyId, 'LIMIT_EXCEPTION_REMOVED', { exceptionId: id, limitKey: exception.limitKey });
      return this.view(orm, companyId);
    });
  }

  /** OD-18/OD-63: a record only; any allowed currency, stored in minor units. */
  async recordPayment(actor: TokenPayload, companyId: string, input: PaymentInput) {
    return this.write(actor, companyId, async (tx) => {
      const orm = tx.orm.public;
      const { periodFrom, periodTo } = paymentPeriod(input.periodFrom, input.periodTo);
      const amountMinor = paymentMinor(input.amount, input.currency);
      const created = await orm.CompanyPayment.create({
        companyId,
        periodFrom,
        periodTo,
        amountMinor,
        currency: input.currency,
        note: input.note?.trim() ? input.note.trim() : null,
        recordedById: actor.sub,
        revision: 1,
      });
      await this.audit(tx, actor, companyId, 'PAYMENT_RECORDED', {
        paymentId: created.id, periodFrom, periodTo, amount: amount(amountMinor, input.currency), currency: input.currency,
      });
      const view = await this.view(orm, companyId);
      return { ...view, payment: view.payments.find((p) => p.id === created.id) };
    });
  }

  /** OD-67: payments are immutable; a void marks the row and keeps it. */
  async voidPayment(actor: TokenPayload, companyId: string, id: string, revision: number, reason: string) {
    return this.write(actor, companyId, async (tx) => {
      const orm = tx.orm.public;
      const payment = await orm.CompanyPayment.where({ id, companyId }).first();
      if (!payment) throw new NotFoundException('Payment not found');
      if (payment.voidedAt) throw new ConflictException('Payment already voided');
      if (payment.revision !== revision) throw new ConflictException('Payment changed; reload and try again');
      await orm.CompanyPayment.where({ id, companyId, revision }).update({
        voidedAt: Temporal.Now.instant(),
        voidedById: actor.sub,
        voidReason: reason,
        revision: revision + 1,
      });
      await this.audit(tx, actor, companyId, 'PAYMENT_VOIDED', { paymentId: id, reason });
      return this.view(orm, companyId);
    });
  }
}

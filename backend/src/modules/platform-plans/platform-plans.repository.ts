import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { PlatformRepository } from '../platform/platform.repository.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import {
  LEGACY_PLAN_KEY,
  assertPlanWritable,
  matchesPlanSearch,
  type PlanFields,
} from './platform-plan-policy.js';

type Transaction = Parameters<
  Parameters<PrismaService['db']['transaction']>[0]
>[0];
type Orm = PrismaService['db']['orm']['public'];
type Plan = NonNullable<Awaited<ReturnType<Orm['PlatformPlan']['first']>>>;
type Version = NonNullable<
  Awaited<ReturnType<Orm['PlatformPlanVersion']['first']>>
>;
export type PlanStatusFilter = 'ACTIVE' | 'ARCHIVED' | 'ALL';
/** The catalogue is small and platform-wide; the list is bounded defensively. */
const LIST_LIMIT = 200;

function view(plan: Plan, version: Version) {
  return {
    id: plan.id,
    status: plan.status,
    legacy: plan.systemKey === LEGACY_PLAN_KEY,
    revision: plan.revision,
    versionId: version.id,
    version: version.version,
    nameAr: version.nameAr,
    nameEn: version.nameEn,
    descriptionAr: version.descriptionAr,
    descriptionEn: version.descriptionEn,
    maxDrivers: version.maxDrivers,
    maxStaffUsers: version.maxStaffUsers,
    maxMerchants: version.maxMerchants,
    maxParcelsPerMonth: version.maxParcelsPerMonth,
    createdAt: plan.createdAt.toString(),
    updatedAt: plan.updatedAt.toString(),
  };
}

/** OD-17/OD-60: SUPER_ADMIN-only (OD-55) platform plan catalogue with immutable versions. */
@Injectable()
export class PlatformPlansRepository {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PlatformRepository) private readonly platform: PlatformRepository,
  ) {}
  private write<T>(operation: (tx: Transaction) => Promise<T>) {
    return this.prisma.db.transaction(async (tx) => {
      // All catalogue writes are serialized; row locks and revisions guard each plan.
      await tx.execute(
        this.prisma.db.raw.sql`SELECT pg_advisory_xact_lock(73421, 60)`
          .affectedCount()
          .build(),
      );
      return operation(tx);
    });
  }
  private async lockedPlan(tx: Transaction, actor: TokenPayload, id: string) {
    await this.platform.identity(actor, tx);
    await tx.execute(
      this.prisma.db.raw
        .sql`SELECT "id" FROM "platform_plans" WHERE "id"=${id} FOR UPDATE`
        .affectedCount()
        .build(),
    );
    const plan = await tx.orm.public.PlatformPlan.where({ id }).first();
    if (!plan) throw new NotFoundException('Plan not found');
    return plan;
  }
  private async current(orm: Orm, plan: Plan) {
    const version = await orm.PlatformPlanVersion.where({
      planId: plan.id,
      version: plan.currentVersion,
    }).first();
    if (!version) throw new NotFoundException('Plan not found');
    return version;
  }
  private async event(
    tx: Transaction,
    actor: TokenPayload,
    plan: Plan,
    version: Version,
    action: 'PLAN_CREATED' | 'PLAN_VERSIONED' | 'PLAN_ARCHIVED',
    details: Record<string, string | number | null>,
  ) {
    await tx.orm.public.PlatformPlanEvent.create({
      planId: plan.id,
      versionId: version.id,
      actorId: actor.sub,
      action,
      details: { version: version.version, revision: plan.revision, ...details },
    });
  }
  async list(actor: TokenPayload, status: PlanStatusFilter, search = '') {
    await this.platform.identity(actor);
    const orm = this.prisma.db.orm.public;
    const query =
      status === 'ALL' ? orm.PlatformPlan : orm.PlatformPlan.where({ status });
    const plans = await query
      .orderBy((p) => p.createdAt.asc())
      .limit(LIST_LIMIT)
      .all();
    const versions = plans.length
      ? await orm.PlatformPlanVersion.where((v) =>
          v.planId.in(plans.map((p) => p.id)),
        ).all()
      : [];
    const byKey = new Map(versions.map((v) => [`${v.planId}:${v.version}`, v]));
    return {
      items: plans.flatMap((plan) => {
        const version = byKey.get(`${plan.id}:${plan.currentVersion}`);
        return version && matchesPlanSearch(version, search)
          ? [view(plan, version)]
          : [];
      }),
    };
  }
  async details(actor: TokenPayload, id: string) {
    await this.platform.identity(actor);
    const orm = this.prisma.db.orm.public;
    const plan = await orm.PlatformPlan.where({ id }).first();
    if (!plan) throw new NotFoundException('Plan not found');
    const versions = await orm.PlatformPlanVersion.where({ planId: id })
      .orderBy((v) => v.version.desc())
      .all();
    const current = versions.find((v) => v.version === plan.currentVersion);
    if (!current) throw new NotFoundException('Plan not found');
    return {
      plan: view(plan, current),
      versions: versions.map((v) => ({
        id: v.id,
        version: v.version,
        nameAr: v.nameAr,
        nameEn: v.nameEn,
        createdAt: v.createdAt.toString(),
      })),
    };
  }
  async create(actor: TokenPayload, fields: PlanFields) {
    return this.write(async (tx) => {
      await this.platform.identity(actor, tx);
      const plan = await tx.orm.public.PlatformPlan.create({
        status: 'ACTIVE',
        revision: 1,
        currentVersion: 1,
        createdById: actor.sub,
      });
      const version = await tx.orm.public.PlatformPlanVersion.create({
        planId: plan.id,
        version: 1,
        ...fields,
        createdById: actor.sub,
      });
      await this.event(tx, actor, plan, version, 'PLAN_CREATED', {
        nameEn: fields.nameEn,
      });
      return { plan: view(plan, version) };
    });
  }
  async addVersion(
    actor: TokenPayload,
    id: string,
    revision: number,
    fields: PlanFields,
  ) {
    return this.write(async (tx) => {
      const plan = await this.lockedPlan(tx, actor, id);
      assertPlanWritable(plan, revision);
      const previous = await this.current(tx.orm.public, plan);
      const version = await tx.orm.public.PlatformPlanVersion.create({
        planId: plan.id,
        version: plan.currentVersion + 1,
        ...fields,
        createdById: actor.sub,
      });
      const updated = await tx.orm.public.PlatformPlan.where({
        id: plan.id,
      }).update({
        currentVersion: version.version,
        revision: plan.revision + 1,
      });
      if (!updated) throw new NotFoundException('Plan not found');
      await this.event(tx, actor, updated, version, 'PLAN_VERSIONED', {
        previousVersionId: previous.id,
        nameEn: fields.nameEn,
      });
      return { plan: view(updated, version) };
    });
  }
  async archive(actor: TokenPayload, id: string, revision: number) {
    return this.write(async (tx) => {
      const plan = await this.lockedPlan(tx, actor, id);
      assertPlanWritable(plan, revision);
      const version = await this.current(tx.orm.public, plan);
      const updated = await tx.orm.public.PlatformPlan.where({
        id: plan.id,
      }).update({ status: 'ARCHIVED', revision: plan.revision + 1 });
      if (!updated) throw new NotFoundException('Plan not found');
      await this.event(tx, actor, updated, version, 'PLAN_ARCHIVED', {
        previousStatus: plan.status,
      });
      return { plan: view(updated, version) };
    });
  }
}

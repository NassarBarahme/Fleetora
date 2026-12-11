import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Temporal } from 'temporal-polyfill';
import { PrismaService } from '../prisma/prisma.service.js';
import { PlatformRepository } from '../platform/platform.repository.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import {
  companyOperable,
  companyTransition,
} from './company-policy.js';
import { decideCompanyAccess, enforceSubscriptionPhase } from './company-access.gate.js';
import { endsOnBounds } from '../platform-plans/company-attention.js';
import { countUsage, readEffectiveLimits, readNearLimitCompanies } from '../platform-plans/company-usage.counter.js';
import { hebronMonth, usageView } from '../platform-plans/usage-policy.js';
import { readGraceDays, readSubscriptionStatus, readSubscriptionStatuses } from '../platform-plans/subscription-phase.js';
import { businessDate } from '../../common/business-time.js';
import { adminInvitationState, resendLimitReached } from './admin-invitation.js';
import { revokePendingInvitations } from './invitation-revocation.js';
import { normalizeLookupSearch } from '../parcels/lookup-search.js';
import { STATUS_EVENT_ACTIONS, companyStatusHistory } from './company-history.js';
import { changedProfileFields, nextProfile, type StoredProfile } from './company-profile-changes.js';
import { LOGO_CONTENT_TYPE, type ProcessedLogo } from './company-logo.policy.js';
import { isStaffRole } from '../staff/staff.types.js';
import {
  legacyPlanVersionId,
  recordPlanLink,
} from '../platform-plans/legacy-plan.js';
import type {
  CompanyCustodySettingDto,
  CompanyPageDto,
  CompanyProofPolicyDto,
  CompanyProfileDto,
  CompanyTransitionDto,
  CreateCompanyDto,
} from './companies.dto.js';
type Transaction = Parameters<
  Parameters<PrismaService['db']['transaction']>[0]
>[0];
type Company = NonNullable<
  Awaited<ReturnType<PrismaService['Company']['first']>>
>;
type InvitationInput = { tokenHash: string; expiresAt: Temporal.Instant };
/** OD-56: the linked platform plan version, shown read-only instead of the deprecated enum. */
type LinkedPlan = { nameAr: string; nameEn: string; version: number };
function profile(company: Company, platformPlan: LinkedPlan | null) {
  return {
    id: company.id,
    name: company.name,
    phone: company.phone,
    address: company.address,
    email: company.email,
    website: company.website,
    taxNumber: company.taxNumber,
    approvalStatus: company.approvalStatus,
    suspended: company.suspended,
    status: company.suspended ? 'SUSPENDED' : company.approvalStatus,
    rejectionReason: company.rejectionReason,
    currency: company.currency,
    // OD-232: the driver custody switch (additive).
    requireCustodyBeforeStart: company.requireCustodyBeforeStart,
    // OD-235: the proof-of-delivery default (additive).
    proofOfDeliveryPolicy: company.proofOfDeliveryPolicy,
    platformPlan,
    revision: company.revision,
    createdAt: company.createdAt.toString(),
    updatedAt: company.updatedAt.toString(),
  };
}
@Injectable()
export class CompaniesRepository {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PlatformRepository) private readonly platform: PlatformRepository,
  ) {}
  authorize(actor: TokenPayload, tx?: Transaction) {
    return this.platform.identity(actor, tx);
  }
  private async linkedPlans(companies: Company[], tx?: Transaction) {
    const orm = tx?.orm.public ?? this.prisma.db.orm.public;
    const ids = [
      ...new Set(
        companies.flatMap((c) =>
          c.platformPlanVersionId ? [c.platformPlanVersionId] : [],
        ),
      ),
    ];
    const versions = ids.length
      ? await orm.PlatformPlanVersion.where((v) => v.id.in(ids)).all()
      : [];
    return new Map<string, LinkedPlan>(
      versions.map((v) => [
        v.id,
        { nameAr: v.nameAr, nameEn: v.nameEn, version: v.version },
      ]),
    );
  }
  private async view(company: Company, tx?: Transaction) {
    const plans = await this.linkedPlans([company], tx);
    return profile(
      company,
      plans.get(company.platformPlanVersionId ?? '') ?? null,
    );
  }
  private async transaction<T>(operation: (tx: Transaction) => Promise<T>) {
    try {
      return await this.prisma.db.transaction(operation);
    } catch (error: unknown) {
      if (
        typeof error === 'object' &&
        error !== null &&
        (('sqlState' in error && error.sqlState === '23505') ||
          ('code' in error && ['P2002', '23505'].includes(String(error.code))))
      )
        throw new ConflictException('An account already uses this email');
      throw error;
    }
  }
  private async lockUser(tx: Transaction, id: string) {
    await tx.execute(
      this.prisma.db.raw.sql`SELECT id FROM users WHERE id=${id} FOR UPDATE`
        .affectedCount()
        .build(),
    );
  }
  private async lockCompany(tx: Transaction, id: string) {
    await tx.execute(
      this.prisma.db.raw.sql`SELECT id FROM companies WHERE id=${id} FOR UPDATE`
        .affectedCount()
        .build(),
    );
    const company = await tx.orm.public.Company.where({ id }).first();
    if (!company) throw new NotFoundException('Company not found');
    return company;
  }
  private async owner(
    actor: TokenPayload,
    company: Company,
    tx?: Transaction,
    write = false,
  ) {
    const orm = tx?.orm.public ?? this.prisma.db.orm.public;
    const user = await orm.User.where({ id: actor.sub }).first();
    if (
      !user?.isActive ||
      !user.isEmailVerified ||
      !decideCompanyAccess(company, 'session', actor.companyVersion ?? 0).allowed
    )
      throw new UnauthorizedException();
    if (
      user.companyId !== company.id ||
      actor.orgId !== company.id ||
      user.role === 'PLATFORM_ADMIN' ||
      user.role !== actor.role ||
      (write && user.role !== 'COMPANY_ADMIN')
    )
      throw new ForbiddenException('Company administrator permission required');
  }
  private async audit(
    tx: Transaction,
    actorId: string,
    companyId: string,
    action: string,
    details: Record<string, string | number | boolean | null>,
  ) {
    await tx.orm.public.CompanyAccessEvent.create({
      companyId,
      actorId,
      action,
      details,
    });
  }
  /** City for each company from its headquarters locality (OD-25); one batched read. */
  private async cities(ids: string[]) {
    const rows = ids.length
      ? await this.prisma.db.orm.public.CompanyHeadquarters.where((h) => h.companyId.in(ids)).all()
      : [];
    return new Map(rows.map((row) => [row.companyId, row]));
  }
  /** Companies at >= 90% of any effective limit (the shared rule of the inbox, BR-049). */
  private async nearLimitIds(today: string) {
    const db = this.prisma.db;
    const linked = await db.runtime().query(
      db.raw.sql`SELECT id FROM companies WHERE "platformPlanVersionId" IS NOT NULL`.returnsRow({ id: 'pg/text@1' }).build(),
    );
    return [...(await readNearLimitCompanies(db, linked.map((row) => row.id), today)).keys()];
  }
  async list(actor: TokenPayload, query: CompanyPageDto) {
    await this.authorize(actor);
    const term = normalizeLookupSearch(query.search ?? ''),
      status = query.status ?? '',
      planId = query.planId ?? '';
    const db = this.prisma.db;
    const raw = db.raw;
    const runtime = db.runtime();
    // One instant drives the filters and the phase shown in each row, so they cannot disagree (OD-95).
    const now = Temporal.Now.instant();
    const today = businessDate(now);
    const graceDays = await readGraceDays(db.orm.public);
    const bounds = endsOnBounds({ phase: query.phase, expiresWithinDays: query.expiresWithinDays }, graceDays, today);
    const bound = { none: bounds.includeNone ? 'yes' : 'no', min: bounds.min ?? '', max: bounds.max ?? '' };
    // Near-limit uses the usage tab's effective limits; the matching ids join the same query.
    const nearIds = query.nearLimit ? await this.nearLimitIds(today) : null;
    const nearList = (nearIds ?? []).join(',');
    const asc = (query.direction ?? 'desc') === 'asc' ? 'asc' : 'desc';
    const sort = query.sort ?? '';
    const [ids, grouped] = await Promise.all([
      runtime.query(
        raw.sql`
      SELECT c.id FROM companies c
      LEFT JOIN LATERAL (SELECT a."endsOn" FROM company_plan_assignments a WHERE a."companyId"=c.id ORDER BY a.sequence DESC LIMIT 1) cur ON true
      WHERE (${status}='' OR (CASE WHEN c.suspended THEN 'SUSPENDED' ELSE c."approvalStatus"::text END)=${status})
      AND strpos(lower(translate(regexp_replace(c.name || ' ' || coalesce(c.phone,''), '[ؐ-ًؚ-ٰٟۖ-ۭـ]', '', 'g'), 'أإآةى', 'اااهي')), ${term})>0
      AND (${planId}='' OR c."platformPlanVersionId" IN (SELECT v.id FROM platform_plan_versions v WHERE v."planId"=${planId}))
      AND (CASE WHEN cur."endsOn" IS NULL THEN ${bound.none}='yes' ELSE (${bound.min}='' OR cur."endsOn">=${bound.min}) AND (${bound.max}='' OR cur."endsOn"<=${bound.max}) END)
      AND (${nearIds === null ? 'all' : 'near'}='all' OR c.id = ANY(string_to_array(${nearList}, ',')))
      ORDER BY
        (CASE WHEN ${sort}='name' AND ${asc}='asc' THEN lower(c.name) END) ASC,
        (CASE WHEN ${sort}='name' AND ${asc}='desc' THEN lower(c.name) END) DESC,
        (CASE WHEN ${sort}='expiresAt' AND ${asc}='asc' THEN cur."endsOn" END) ASC NULLS LAST,
        (CASE WHEN ${sort}='expiresAt' AND ${asc}='desc' THEN cur."endsOn" END) DESC NULLS LAST,
        (CASE WHEN ${sort}='createdAt' AND ${asc}='asc' THEN c."createdAt" END) ASC,
        c."createdAt" DESC,c.id LIMIT ${query.pageSize + 1} OFFSET ${(query.page - 1) * query.pageSize}
    `
          .returnsRow({ id: 'pg/text@1' })
          .build(),
      ),
      // OD-75: tab counts use the same search, plan and subscription filters, ignoring the status tab.
      runtime.query(
        raw.sql`
      SELECT (CASE WHEN c.suspended THEN 'SUSPENDED' ELSE c."approvalStatus"::text END) AS status, count(*)::int AS count
      FROM companies c
      LEFT JOIN LATERAL (SELECT a."endsOn" FROM company_plan_assignments a WHERE a."companyId"=c.id ORDER BY a.sequence DESC LIMIT 1) cur ON true
      WHERE strpos(lower(translate(regexp_replace(c.name || ' ' || coalesce(c.phone,''), '[ؐ-ًؚ-ٰٟۖ-ۭـ]', '', 'g'), 'أإآةى', 'اااهي')), ${term})>0
      AND (${planId}='' OR c."platformPlanVersionId" IN (SELECT v.id FROM platform_plan_versions v WHERE v."planId"=${planId}))
      AND (CASE WHEN cur."endsOn" IS NULL THEN ${bound.none}='yes' ELSE (${bound.min}='' OR cur."endsOn">=${bound.min}) AND (${bound.max}='' OR cur."endsOn"<=${bound.max}) END)
      AND (${nearIds === null ? 'all' : 'near'}='all' OR c.id = ANY(string_to_array(${nearList}, ',')))
      GROUP BY 1
    `
          .returnsRow({ status: 'pg/text@1', count: 'pg/int4@1' })
          .build(),
      ),
    ]);
    const counts = { PENDING: 0, ACTIVE: 0, SUSPENDED: 0, REJECTED: 0 };
    for (const row of grouped)
      if (row.status === 'PENDING' || row.status === 'ACTIVE' || row.status === 'SUSPENDED' || row.status === 'REJECTED')
        counts[row.status] = row.count;
    const all = counts.PENDING + counts.ACTIVE + counts.SUSPENDED + counts.REJECTED;
    const page = ids.slice(0, query.pageSize).map((row) => row.id);
    const rows = page.length
      ? await this.prisma.Company.where((c) => c.id.in(page)).all()
      : [];
    const [plans, cities, phases] = await Promise.all([
      this.linkedPlans(rows),
      this.cities(page),
      readSubscriptionStatuses(this.prisma.db.orm.public, page, now),
    ]);
    const byId = new Map(
      rows.map((row) => [
        row.id,
        {
          ...profile(row, plans.get(row.platformPlanVersionId ?? '') ?? null),
          city: cities.get(row.id)?.locality ?? null,
          // OD-99: subscription phase badge (OD-95).
          subscriptionPhase: phases.get(row.id)?.phase ?? 'ACTIVE',
          subscriptionEndsOn: phases.get(row.id)?.endsOn ?? null,
        },
      ]),
    );
    return {
      items: page.flatMap((id) => {
        const item = byId.get(id);
        return item ? [item] : [];
      }),
      page: query.page,
      pageSize: query.pageSize,
      hasNext: ids.length > query.pageSize,
      total: status === 'PENDING' || status === 'ACTIVE' || status === 'SUSPENDED' || status === 'REJECTED' ? counts[status] : all,
      counts: { ALL: all, ...counts },
    };
  }
  async details(actor: TokenPayload, id: string) {
    await this.authorize(actor);
    const company = await this.prisma.Company.where({ id }).first();
    if (!company) throw new NotFoundException('Company not found');
    const admins = await this.prisma.User.where({
      companyId: id,
      role: 'COMPANY_ADMIN',
    })
      .select('id', 'fullName', 'email', 'isActive', 'isEmailVerified')
      .orderBy((u) => u.createdAt.asc())
      .limit(20)
      .all();
    const orm = this.prisma.db.orm.public;
    const [events, statusEvents, headquarters] = await Promise.all([
      orm.CompanyAccessEvent.where({ companyId: id })
        .orderBy([(e) => e.createdAt.desc(), (e) => e.sequence.desc()])
        .limit(50)
        .all(),
      // OD-76: status history from the company's own audit events, newest first.
      orm.CompanyAccessEvent.where({ companyId: id })
        .where((e) => e.action.in([...STATUS_EVENT_ACTIONS]))
        .orderBy([(e) => e.createdAt.desc(), (e) => e.sequence.desc()])
        .limit(100)
        .all(),
      orm.CompanyHeadquarters.where({ companyId: id }).first(),
    ]);
    const actorIds = [...new Set(statusEvents.map((e) => e.actorId))];
    const actors = actorIds.length
      ? await this.prisma.User.where((u) => u.id.in(actorIds)).select('id', 'fullName').all()
      : [];
    const names = new Map(actors.map((u) => [u.id, u.fullName]));
    return {
      company: {
        ...(await this.view(company)),
        // OD-99: subscription phase badge (OD-95).
        subscriptionPhase: (await readSubscriptionStatus(this.prisma.db.orm.public, id)).phase,
      },
      primaryAdminId: company.primaryAdminId,
      adminInvitation: await this.adminInvitation(id),
      admins: admins.map((u) => ({
        id: u.id,
        name: u.fullName,
        email: u.email,
        active: u.isActive,
        verified: u.isEmailVerified,
      })),
      // OD-25: city and headquarters address only; coordinates are not returned.
      headquarters: headquarters
        ? { locality: headquarters.locality, street: headquarters.street, landmark: headquarters.landmark }
        : null,
      statusHistory: companyStatusHistory(
        statusEvents.map((e) => ({ id: e.id, action: e.action, createdAt: e.createdAt.toString(), details: e.details, actorId: e.actorId })),
        names,
        company.createdAt.toString(),
      ),
      events: events.map((e) => ({
        id: e.id,
        action: e.action,
        details: e.details,
        createdAt: e.createdAt.toString(),
      })),
    };
  }
  /** Platform-only view of the latest administrator invitation: its state and expiry, never the token or hash. */
  private async adminInvitation(companyId: string) {
    const latest = await this.prisma.db.orm.public.CompanyAdminInvitation.where({ companyId })
      .orderBy((i) => i.createdAt.desc())
      .first();
    const state = adminInvitationState(latest ?? null, Temporal.Now.instant());
    return { state, expiresAt: latest && state === 'PENDING' ? latest.expiresAt.toString() : null };
  }
  async self(actor: TokenPayload, activeOnly = false) {
    if (!actor.orgId) throw new ForbiddenException('Company context required');
    const company = await this.prisma.Company.where({
      id: actor.orgId,
    }).first();
    if (!company) throw new UnauthorizedException();
    await this.owner(actor, company, undefined, activeOnly);
    if (activeOnly && !decideCompanyAccess(company, 'read').allowed)
      throw new ForbiddenException('Company approval required');
    return { company: await this.view(company) };
  }
  /**
   * OD-213: the actor's own company usage against its effective limits. The company comes
   * from the token; only an approved company's active administrator may read it.
   */
  async usage(actor: TokenPayload) {
    if (!actor.orgId) throw new ForbiddenException('Company context required');
    const company = await this.prisma.Company.where({ id: actor.orgId }).first();
    if (!company) throw new UnauthorizedException();
    await this.owner(actor, company, undefined, true);
    if (!decideCompanyAccess(company, 'read').allowed)
      throw new ForbiddenException('Company approval required');
    const db = this.prisma.db;
    const month = hebronMonth();
    const [limits, counts] = await Promise.all([
      readEffectiveLimits(db, company.id),
      countUsage(db, db.runtime(), company.id, month),
    ]);
    return { companyId: company.id, month, items: usageView(limits, counts) };
  }
  private async ownCompany(actor: TokenPayload) {
    if (!actor.orgId) throw new ForbiddenException('Company context required');
    const company = await this.prisma.Company.where({ id: actor.orgId }).first();
    if (!company) throw new UnauthorizedException();
    return company;
  }
  /** The checks every logo change makes, in the caller's transaction. */
  private async checkBranding(actor: TokenPayload, company: Company, tx: Transaction) {
    await this.owner(actor, company, tx, true);
    if (!decideCompanyAccess(company, 'company.branding').allowed)
      throw new ConflictException('Company transition is not allowed');
    // OD-97: a READ_ONLY company cannot change its logo.
    await enforceSubscriptionPhase(tx, company.id, 'company.branding', 'company');
  }
  /** OD-215: refuses an unauthorised change before any image is decoded or rate-limited. */
  async authorizeLogoChange(actor: TokenPayload): Promise<string> {
    const company = await this.ownCompany(actor);
    await this.transaction((tx) => this.checkBranding(actor, company, tx));
    return company.id;
  }
  /** OD-214/OD-215: stores the processed logo for the actor's own company and audits the change. */
  async saveLogo(actor: TokenPayload, logo: ProcessedLogo): Promise<{ version: number }> {
    if (!actor.orgId) throw new ForbiddenException('Company context required');
    return this.transaction(async (tx) => {
      const company = await this.lockCompany(tx, actor.orgId);
      await this.lockUser(tx, actor.sub);
      await this.checkBranding(actor, company, tx);
      const previous = await tx.orm.public.CompanyLogo.where({ companyId: company.id }).first();
      const version = (previous?.version ?? 0) + 1;
      const row = {
        bytes: logo.data,
        contentType: LOGO_CONTENT_TYPE,
        byteSize: logo.byteSize,
        version,
        updatedAt: Temporal.Instant.fromEpochMilliseconds(Date.now()),
      };
      if (previous) await tx.orm.public.CompanyLogo.where({ companyId: company.id }).update(row);
      else await tx.orm.public.CompanyLogo.create({ companyId: company.id, ...row });
      // Never the image, its name or its client-claimed type.
      await this.audit(tx, actor.sub, company.id, 'COMPANY_LOGO_CHANGED', { version, byteSize: logo.byteSize });
      return { version };
    });
  }
  /** Removing a logo that does not exist is a quiet no-op: nothing changed, so nothing is audited. */
  async removeLogo(actor: TokenPayload): Promise<{ version: null }> {
    if (!actor.orgId) throw new ForbiddenException('Company context required');
    return this.transaction(async (tx) => {
      const company = await this.lockCompany(tx, actor.orgId);
      await this.lockUser(tx, actor.sub);
      await this.checkBranding(actor, company, tx);
      const previous = await tx.orm.public.CompanyLogo.where({ companyId: company.id }).first();
      if (previous) {
        await tx.orm.public.CompanyLogo.where({ companyId: company.id }).delete();
        await this.audit(tx, actor.sub, company.id, 'COMPANY_LOGO_REMOVED', { version: previous.version });
      }
      return { version: null };
    });
  }
  /** OD-215: the own company's logo for company staff; the company always comes from the token. */
  async readLogo(actor: TokenPayload): Promise<{ bytes: Buffer; version: number }> {
    const company = await this.ownCompany(actor);
    await this.owner(actor, company);
    if (!isStaffRole(actor.role) || !decideCompanyAccess(company, 'read').allowed)
      throw new ForbiddenException('Company staff permission required');
    const row = await this.prisma.db.orm.public.CompanyLogo.where({ companyId: company.id }).first();
    if (!row) throw new NotFoundException('The company has no logo');
    return { bytes: Buffer.from(row.bytes), version: row.version };
  }
  async save(actor: TokenPayload, input: CompanyProfileDto, resubmit: boolean) {
    if (!actor.orgId) throw new ForbiddenException('Company context required');
    return this.transaction(async (tx) => {
      const company = await this.lockCompany(tx, actor.orgId);
      await this.lockUser(tx, actor.sub);
      await this.owner(actor, company, tx, true);
      if (company.revision !== input.revision)
        throw new ConflictException(
          'Company changed. Refresh before trying again',
        );
      if (
        resubmit
          ? company.approvalStatus !== 'REJECTED'
          : !decideCompanyAccess(company, 'company.profile').allowed
      )
        throw new ConflictException('Company transition is not allowed');
      // OD-97: a READ_ONLY company cannot edit its profile; resubmission happens before approval.
      if (!resubmit) await enforceSubscriptionPhase(tx, company.id, 'company.profile', 'company');
      const before: StoredProfile = { name: company.name, phone: company.phone, address: company.address, email: company.email, website: company.website, taxNumber: company.taxNumber };
      const next = nextProfile(before, input);
      const updated = await tx.orm.public.Company.where({
        id: company.id,
      }).update({
        ...next,
        revision: company.revision + 1,
        ...(resubmit
          ? { approvalStatus: 'PENDING', rejectionReason: null }
          : {}),
      });
      if (!updated)
        throw new ConflictException(
          'Company changed. Refresh before trying again',
        );
      await this.audit(
        tx,
        actor.sub,
        company.id,
        resubmit ? 'COMPANY_RESUBMITTED' : 'COMPANY_PROFILE_CHANGED',
        // OD-212: the names of the changed fields only, never their values.
        { revision: updated.revision, changed: changedProfileFields(before, input).join(',') },
      );
      return { company: await this.view(updated, tx) };
    });
  }
  /**
   * OD-232: the own company's driver custody switch, under the company lock,
   * revision-checked, by an active COMPANY_ADMIN of an approved company that
   * is not READ_ONLY (a configuration edit, OD-97, like the profile).
   */
  async saveCustodySetting(actor: TokenPayload, input: CompanyCustodySettingDto) {
    if (!actor.orgId) throw new ForbiddenException('Company context required');
    return this.transaction(async (tx) => {
      const company = await this.lockCompany(tx, actor.orgId);
      await this.lockUser(tx, actor.sub);
      await this.owner(actor, company, tx, true);
      if (company.revision !== input.revision)
        throw new ConflictException('Company changed. Refresh before trying again');
      if (!decideCompanyAccess(company, 'company.profile').allowed)
        throw new ConflictException('Company transition is not allowed');
      await enforceSubscriptionPhase(tx, company.id, 'company.profile', 'company');
      const updated = await tx.orm.public.Company.where({ id: company.id }).update({
        requireCustodyBeforeStart: input.requireCustodyBeforeStart,
        revision: company.revision + 1,
      });
      if (!updated)
        throw new ConflictException('Company changed. Refresh before trying again');
      await this.audit(tx, actor.sub, company.id, 'COMPANY_CUSTODY_SETTING_CHANGED', {
        revision: updated.revision,
        previous: company.requireCustodyBeforeStart,
        requireCustodyBeforeStart: updated.requireCustodyBeforeStart,
      });
      return { company: await this.view(updated, tx) };
    });
  }
  /** OD-235: the company proof-of-delivery default; same rules as the custody switch (OD-232). */
  async saveProofPolicy(actor: TokenPayload, input: CompanyProofPolicyDto) {
    if (!actor.orgId) throw new ForbiddenException('Company context required');
    return this.transaction(async (tx) => {
      const company = await this.lockCompany(tx, actor.orgId);
      await this.lockUser(tx, actor.sub);
      await this.owner(actor, company, tx, true);
      if (company.revision !== input.revision)
        throw new ConflictException('Company changed. Refresh before trying again');
      if (!decideCompanyAccess(company, 'company.profile').allowed)
        throw new ConflictException('Company transition is not allowed');
      await enforceSubscriptionPhase(tx, company.id, 'company.profile', 'company');
      const updated = await tx.orm.public.Company.where({ id: company.id }).update({
        proofOfDeliveryPolicy: input.proofOfDeliveryPolicy,
        revision: company.revision + 1,
      });
      if (!updated)
        throw new ConflictException('Company changed. Refresh before trying again');
      await this.audit(tx, actor.sub, company.id, 'COMPANY_PROOF_POLICY_CHANGED', {
        revision: updated.revision,
        previous: company.proofOfDeliveryPolicy,
        proofOfDeliveryPolicy: updated.proofOfDeliveryPolicy,
      });
      return { company: await this.view(updated, tx) };
    });
  }
  async transition(
    actor: TokenPayload,
    id: string,
    input: CompanyTransitionDto,
  ) {
    await this.authorize(actor);
    return this.transaction(async (tx) => {
      const company = await this.lockCompany(tx, id);
      await this.lockUser(tx, actor.sub);
      await this.authorize(actor, tx);
      if (company.revision !== input.revision)
        throw new ConflictException(
          'Company changed. Refresh before trying again',
        );
      const change = companyTransition(company, input.action, input.reason);
      const revokeSessions =
        input.action === 'suspend' || input.action === 'reactivate';
      const updated = await tx.orm.public.Company.where({ id }).update({
        ...change,
        revision: company.revision + 1,
        // OD-57: approving a company that has no plan link links Legacy v1.
        ...(input.action === 'approve' && !company.platformPlanVersionId
          ? { platformPlanVersionId: await legacyPlanVersionId(tx) }
          : {}),
        ...(revokeSessions ? { accessVersion: company.accessVersion + 1 } : {}),
      });
      if (!updated)
        throw new ConflictException(
          'Company changed. Refresh before trying again',
        );
      // OD-62: a new Legacy link is recorded as the next assignment.
      if (updated.platformPlanVersionId && !company.platformPlanVersionId)
        await recordPlanLink(tx, id, updated.platformPlanVersionId, actor.sub);
      if (revokeSessions)
        await tx.execute(
          this.prisma.db.raw
            .sql`UPDATE users SET "refreshToken"=NULL WHERE "companyId"=${id}`
            .affectedCount()
            .build(),
        );
      // OD-84: suspension revokes every pending staff, driver and merchant
      // invitation under this company lock; reactivation restores none.
      if (input.action === 'suspend')
        await revokePendingInvitations(tx, {
          companyId: id,
          actorId: actor.sub,
          reason: 'COMPANY_SUSPENDED',
        });
      const actions = {
        approve: 'COMPANY_APPROVED',
        reject: 'COMPANY_REJECTED',
        suspend: 'COMPANY_SUSPENDED',
        reactivate: 'COMPANY_REACTIVATED',
      };
      await this.audit(tx, actor.sub, id, actions[input.action], {
        previousStatus: company.approvalStatus,
        previousSuspended: company.suspended,
        approvalStatus: updated.approvalStatus,
        suspended: updated.suspended,
        reason: input.reason?.trim() || null,
      });
      return { company: await this.view(updated, tx) };
    });
  }
  async create(
    actor: TokenPayload,
    input: CreateCompanyDto,
    password: string,
    invitation: InvitationInput,
  ) {
    return this.transaction(async (tx) => {
      await this.lockUser(tx, actor.sub);
      await this.authorize(actor, tx);
      if (
        await tx.orm.public.User.where((u) =>
          u.email.ilike(input.adminEmail.replace(/[\\%_]/g, '\\$&')),
        ).first()
      )
        throw new ConflictException('An account already uses this email');
      const legacyVersionId = await legacyPlanVersionId(tx);
      const company = await tx.orm.public.Company.create({
        name: input.name.trim(),
        phone: input.phone?.trim() || null,
        address: input.address?.trim() || null,
        currency: input.currency,
        approvalStatus: 'ACTIVE',
        suspended: false,
        platformPlanVersionId: legacyVersionId,
      });
      const admin = await tx.orm.public.User.create({
        companyId: company.id,
        role: 'COMPANY_ADMIN',
        fullName: input.adminName.trim(),
        email: input.adminEmail,
        password,
        isActive: false,
        isEmailVerified: false,
      });
      await tx.orm.public.Company.where({ id: company.id }).update({
        primaryAdminId: admin.id,
      });
      // OD-62: the Legacy link is the first assignment.
      await recordPlanLink(tx, company.id, legacyVersionId, actor.sub);
      const row = await tx.orm.public.CompanyAdminInvitation.create({
        companyId: company.id,
        userId: admin.id,
        issuedById: actor.sub,
        ...invitation,
      });
      await this.audit(tx, actor.sub, company.id, 'COMPANY_CREATED', {
        primaryAdminId: admin.id,
      });
      return {
        company: await this.view(company, tx),
        invitationId: row.id,
        email: admin.email!,
        name: admin.fullName,
      };
    });
  }
  async reissue(actor: TokenPayload, id: string, invitation: InvitationInput) {
    await this.authorize(actor);
    return this.transaction(async (tx) => {
      const company = await this.lockCompany(tx, id);
      await this.lockUser(tx, actor.sub);
      await this.authorize(actor, tx);
      if (!companyOperable(company) || !company.primaryAdminId)
        throw new ConflictException('Company transition is not allowed');
      const user = await tx.orm.public.User.where({
        id: company.primaryAdminId,
        companyId: id,
        role: 'COMPANY_ADMIN',
        isActive: false,
        isEmailVerified: false,
      }).first();
      if (!user?.email)
        throw new ConflictException('Primary admin is already activated');
      // At most 3 resends per hour per company, counted from the audit log under the company lock.
      const recent = await tx.orm.public.CompanyAccessEvent.where({ companyId: id, action: 'COMPANY_ADMIN_INVITED' })
        .where((e) => e.createdAt.gt(Temporal.Now.instant().subtract({ hours: 1 })))
        .all();
      if (resendLimitReached(recent.map((e) => e.createdAt), Temporal.Now.instant()))
        throw new HttpException('Too many invitation resends for this company. Try again later', HttpStatus.TOO_MANY_REQUESTS);
      for (const old of await tx.orm.public.CompanyAdminInvitation.where({
        companyId: id,
        acceptedAt: null,
        revokedAt: null,
      }).all())
        await tx.orm.public.CompanyAdminInvitation.where({ id: old.id }).update(
          { revokedAt: Temporal.Now.instant() },
        );
      const row = await tx.orm.public.CompanyAdminInvitation.create({
        companyId: id,
        userId: user.id,
        issuedById: actor.sub,
        ...invitation,
      });
      await this.audit(tx, actor.sub, id, 'COMPANY_ADMIN_INVITED', { resent: true });
      return {
        company: await this.view(company, tx),
        invitationId: row.id,
        email: user.email,
        name: user.fullName,
      };
    });
  }
  /** Revokes the pending administrator invitation; the platform owner can then issue a fresh one. */
  async revokeAdminInvitation(actor: TokenPayload, id: string) {
    await this.authorize(actor);
    return this.transaction(async (tx) => {
      const company = await this.lockCompany(tx, id);
      await this.lockUser(tx, actor.sub);
      await this.authorize(actor, tx);
      const pending = await tx.orm.public.CompanyAdminInvitation.where({ companyId: id, acceptedAt: null, revokedAt: null })
        .where((i) => i.expiresAt.gt(Temporal.Now.instant()))
        .orderBy((i) => i.createdAt.desc())
        .first();
      if (!pending) throw new ConflictException('There is no pending invitation to revoke');
      await tx.orm.public.CompanyAdminInvitation.where({ id: pending.id, companyId: id }).update({ revokedAt: Temporal.Now.instant() });
      await this.audit(tx, actor.sub, id, 'COMPANY_ADMIN_INVITATION_REVOKED', {});
      return { company: await this.view(company, tx) };
    });
  }
  async accept(tokenHash: string, name: string, password: string) {
    const initial =
      await this.prisma.db.orm.public.CompanyAdminInvitation.where({
        tokenHash,
      }).first();
    if (!initial)
      throw new BadRequestException('Invitation invalid, used or revoked');
    return this.transaction(async (tx) => {
      const company = await this.lockCompany(tx, initial.companyId);
      const row = await tx.orm.public.CompanyAdminInvitation.where({
        id: initial.id,
        tokenHash,
      }).first();
      if (
        !row ||
        row.acceptedAt ||
        row.revokedAt ||
        !decideCompanyAccess(company, 'company.admin.accept').allowed
      )
        throw new BadRequestException('Invitation invalid, used or revoked');
      // OD-97: allowed in READ_ONLY (platform-issued); kept so the map stays the single authority.
      await enforceSubscriptionPhase(tx, company.id, 'company.admin.accept', 'company');
      if (Temporal.Instant.compare(row.expiresAt, Temporal.Now.instant()) <= 0)
        throw new BadRequestException('Invitation expired');
      await this.lockUser(tx, row.issuedById);
      const issuer = await tx.orm.public.User.where({
        id: row.issuedById,
      }).first();
      await this.authorize(
        {
          sub: row.issuedById,
          role: 'PLATFORM_ADMIN',
          orgId: '',
          email: '',
          sessionVersion: issuer?.authVersion,
        },
        tx,
      );
      await this.lockUser(tx, row.userId);
      const user = await tx.orm.public.User.where({
        id: row.userId,
        companyId: company.id,
        role: 'COMPANY_ADMIN',
        isActive: false,
        isEmailVerified: false,
      }).first();
      if (!user || company.primaryAdminId !== user.id)
        throw new BadRequestException('Invitation invalid, used or revoked');
      await tx.orm.public.User.where({ id: user.id }).update({
        fullName: name,
        password,
        isActive: true,
        isEmailVerified: true,
      });
      await tx.orm.public.CompanyAdminInvitation.where({ id: row.id }).update({
        acceptedAt: Temporal.Now.instant(),
      });
      await this.audit(tx, user.id, company.id, 'COMPANY_ADMIN_ACTIVATED', {});
      return { accepted: true, email: user.email };
    });
  }
}

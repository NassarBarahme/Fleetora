import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { PlatformRepository } from '../platform/platform.repository.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { normalizeLookupSearch } from '../parcels/lookup-search.js';
import { amount } from '../parcels/parcel-domain.js';
import { AUDIT_TYPES, auditActions, auditEntry, emptyLookups, sourceActions, type AuditEntry, type AuditLookups, type AuditRow } from './audit-entry.js';
import { DIACRITICS, FOLD_FROM, FOLD_TO } from './audit-search.js';
import { AUDIT_EXPORT_MAX_ROWS, auditCsv } from './audit-csv.js';
import type { AuditActorsDto, AuditExportDto, AuditFilterDto, AuditPageDto } from './platform-audit.dto.js';

const ACTORS_LIMIT = 20;
const unique = (values: (string | null | undefined)[]) => [...new Set(values.filter((value): value is string => typeof value === 'string' && value.length > 0))];
function field(details: unknown, key: string): unknown {
  return details && typeof details === 'object' && !Array.isArray(details) ? (details as Record<string, unknown>)[key] : undefined;
}
function parse(text: string | null): unknown {
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

/**
 * BR-053 / OD-80: the read-only platform audit log, SUPER_ADMIN only (OD-55). One SQL union over the three
 * platform audit tables, filtered to platform-team actors and system entries; newest first, server-side
 * paging with the filtered total. There is no write path: the log is never edited or deleted here.
 */
@Injectable()
export class PlatformAuditRepository {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PlatformRepository) private readonly platform: PlatformRepository,
  ) {}

  async list(actor: TokenPayload, query: AuditPageDto) {
    await this.platform.identity(actor);
    const offset = (query.page - 1) * query.pageSize;
    const { total, entries } = await this.search(query, query.pageSize, offset);
    return { items: entries, page: query.page, pageSize: query.pageSize, total, hasNext: offset + entries.length < total };
  }

  /**
   * FR-PL-04: the same filtered, newest-first events as the list, as one CSV (at most 10,000 rows).
   * Returned as data, not a stream: the API wraps every response in the standard envelope.
   */
  async export(actor: TokenPayload, query: AuditExportDto) {
    await this.platform.identity(actor);
    const { total, entries } = await this.search(query, AUDIT_EXPORT_MAX_ROWS, 0);
    return {
      filename: 'fleetora-audit-log.csv',
      csv: auditCsv(entries),
      rowCount: entries.length,
      total,
      truncated: total > entries.length,
    };
  }

  private async search(query: AuditFilterDto, limit: number, offset: number) {
    const actions = (query.type ? auditActions(query.type) : AUDIT_TYPES.flatMap((type) => auditActions(type))).join(',');
    const term = normalizeLookupSearch(query.search ?? '');
    const actorId = query.actorId ?? '', companyId = query.companyId ?? '';
    const from = query.from ?? '', to = query.to ?? '';
    const rows = await this.prisma.db.runtime().query(
      this.prisma.db.raw.sql`
        WITH e AS (
          SELECT 'platform'::text AS source, p.id, p.sequence, p."createdAt" AS at, p."actorId", p.action, NULL::text AS "companyId", NULL::text AS "planId", p."subjectId", p.details::jsonb AS details
          FROM platform_access_events p WHERE p.action = ANY(string_to_array(${sourceActions('platform').join(',')}, ','))
          UNION ALL
          SELECT 'company', c.id, c.sequence, c."createdAt", c."actorId", c.action, c."companyId", NULL, NULL, c.details::jsonb
          FROM company_access_events c WHERE c.action = ANY(string_to_array(${sourceActions('company').join(',')}, ','))
          UNION ALL
          SELECT 'plan', l.id, l.sequence, l."createdAt", l."actorId", l.action, NULL, l."planId", NULL, l.details::jsonb
          FROM platform_plan_events l WHERE l.action = ANY(string_to_array(${sourceActions('plan').join(',')}, ','))
        ), f AS (
          SELECT e.* FROM e
          LEFT JOIN users u ON u.id = e."actorId"
          LEFT JOIN companies co ON co.id = e."companyId"
          LEFT JOIN platform_invitations inv ON e.source = 'platform' AND inv.id = e."subjectId"
          LEFT JOIN users su ON e.source = 'platform' AND su.id = e."subjectId"
          LEFT JOIN company_plan_assignments a ON e.action = 'PLAN_ASSIGNED' AND a."companyId" = e."companyId" AND a.sequence::text = e.details->>'sequence'
          LEFT JOIN company_limit_exceptions x ON e.action LIKE 'LIMIT_EXCEPTION_%' AND x.id = e.details->>'exceptionId'
          LEFT JOIN platform_plan_versions pv ON e.source = 'plan' AND pv."planId" = e."planId" AND pv.version::text = e.details->>'version'
          LEFT JOIN platform_plan_versions tv ON e.action = 'PLAN_ASSIGNED' AND tv.id = e.details->>'toVersionId'
          WHERE (e."actorId" IS NULL OR (u."companyId" IS NULL AND u.role::text = 'PLATFORM_ADMIN'))
          AND e.action = ANY(string_to_array(${actions}, ','))
          AND (${actorId} = '' OR e."actorId" = ${actorId})
          AND (${companyId} = '' OR e."companyId" = ${companyId})
          AND e.at >= coalesce((NULLIF(${from}, '')::date)::timestamp AT TIME ZONE 'Asia/Hebron', '-infinity'::timestamptz)
          AND e.at < coalesce((NULLIF(${to}, '')::date + 1)::timestamp AT TIME ZONE 'Asia/Hebron', 'infinity'::timestamptz)
          AND (${term} = '' OR strpos(lower(translate(regexp_replace(concat_ws(' ', u."fullName", co.name, inv.email, su."fullName", e.details->>'reason', a.reason, x.reason, pv."nameEn", pv."nameAr", tv."nameEn", tv."nameAr"), ${DIACRITICS}, '', 'g'), ${FOLD_FROM}, ${FOLD_TO})), ${term}) > 0)
        ), t AS (SELECT count(*)::int AS total FROM f)
        SELECT t.total, p.source, p.id, to_char(p.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS at, p."actorId", p.action, p."companyId", p."planId", p."subjectId", p.details::text AS details
        FROM t LEFT JOIN LATERAL (SELECT * FROM f ORDER BY f.at DESC, f.source, f.sequence DESC, f.id DESC LIMIT ${limit} OFFSET ${offset}) p ON true
        ORDER BY p.at DESC NULLS LAST, p.source, p.sequence DESC, p.id DESC
      `
        .returnsRow({
          total: 'pg/int4@1', source: 'pg/text@1', id: 'pg/text@1', at: 'pg/text@1', actorId: 'pg/text@1', action: 'pg/text@1',
          companyId: 'pg/text@1', planId: 'pg/text@1', subjectId: 'pg/text@1', details: 'pg/text@1',
        })
        .build(),
    );
    const total = rows[0]?.total ?? 0;
    const page: AuditRow[] = rows.flatMap((row) =>
      (row.source === 'platform' || row.source === 'company' || row.source === 'plan') && row.action && row.at
        ? [{ source: row.source, action: row.action, at: row.at, actorId: row.actorId, companyId: row.companyId, planId: row.planId, subjectId: row.subjectId, details: parse(row.details) }]
        : [],
    );
    const lookups = await this.lookups(page);
    return { total, entries: page.map((row) => auditEntry(row, lookups)).filter((entry): entry is AuditEntry => entry !== null) };
  }

  /** UX-01 actor picker: platform team members only (the team is small; normalized name search in memory). */
  async actors(actor: TokenPayload, query: AuditActorsDto) {
    await this.platform.identity(actor);
    const users = await this.prisma.User.where({ role: 'PLATFORM_ADMIN' })
      .where((u) => u.companyId.isNull())
      .select('id', 'fullName')
      .orderBy((u) => u.fullName.asc())
      .all();
    const term = normalizeLookupSearch(query.search ?? '');
    return {
      items: users
        .filter((user) => (query.id ? user.id === query.id : !term || normalizeLookupSearch(user.fullName).includes(term)))
        .slice(0, ACTORS_LIMIT)
        .map((user) => ({ id: user.id, name: user.fullName })),
    };
  }

  /** Batched name/value reads for one page (at most pageSize events): no per-row queries. */
  private async lookups(rows: AuditRow[]): Promise<AuditLookups> {
    const lookups = emptyLookups();
    if (!rows.length) return lookups;
    const orm = this.prisma.db.orm.public;
    const strings = (key: string, of = rows) => unique(of.map((row) => { const value = field(row.details, key); return typeof value === 'string' ? value : null; }));
    const team = rows.filter((row) => row.source === 'platform');
    const userIds = unique([...rows.map((row) => row.actorId), ...team.map((row) => row.subjectId)]);
    const companyIds = unique(rows.map((row) => row.companyId));
    const versionIds = unique([...strings('fromVersionId'), ...strings('toVersionId')]);
    const planIds = unique(rows.filter((row) => row.source === 'plan').map((row) => row.planId));
    const exceptionIds = strings('exceptionId'), paymentIds = strings('paymentId');
    const assigned = rows.filter((row) => row.action === 'PLAN_ASSIGNED');
    const [users, companies, versions, planVersions, invitations, assignments, exceptions, payments] = await Promise.all([
      userIds.length ? this.prisma.User.where((u) => u.id.in(userIds)).select('id', 'fullName').all() : [],
      companyIds.length ? orm.Company.where((c) => c.id.in(companyIds)).all() : [],
      versionIds.length ? orm.PlatformPlanVersion.where((v) => v.id.in(versionIds)).all() : [],
      planIds.length ? orm.PlatformPlanVersion.where((v) => v.planId.in(planIds)).all() : [],
      team.length ? orm.PlatformInvitation.where((i) => i.id.in(unique(team.map((row) => row.subjectId)))).all() : [],
      assigned.length ? orm.CompanyPlanAssignment.where((a) => a.companyId.in(unique(assigned.map((row) => row.companyId)))).all() : [],
      exceptionIds.length ? orm.CompanyLimitException.where((x) => x.id.in(exceptionIds)).all() : [],
      paymentIds.length ? orm.CompanyPayment.where((p) => p.id.in(paymentIds)).all() : [],
    ]);
    const label = (v: { nameAr: string; nameEn: string; version: number }) => ({ nameAr: v.nameAr, nameEn: v.nameEn, version: v.version });
    for (const user of users) lookups.users.set(user.id, user.fullName);
    for (const company of companies) lookups.companies.set(company.id, company.name);
    for (const version of versions) lookups.versions.set(version.id, label(version));
    for (const version of planVersions) lookups.planVersions.set(`${version.planId}:${version.version}`, label(version));
    for (const invitation of invitations) lookups.invitations.set(invitation.id, invitation.email);
    for (const assignment of assignments) lookups.assignments.set(`${assignment.companyId}:${assignment.sequence}`, { reason: assignment.reason });
    for (const exception of exceptions) lookups.exceptions.set(exception.id, { reason: exception.reason, value: exception.value, limitKey: exception.limitKey });
    for (const payment of payments)
      lookups.payments.set(payment.id, { periodFrom: payment.periodFrom, periodTo: payment.periodTo, amount: amount(payment.amountMinor, payment.currency), currency: payment.currency, note: payment.note });
    return lookups;
  }
}

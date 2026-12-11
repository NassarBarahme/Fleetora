import { HttpException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { Temporal } from 'temporal-polyfill';
import { BUSINESS_TIME_ZONE, businessDate, businessDayStart } from '../../common/business-time.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PlatformRepository } from './platform.repository.js';

type Transaction = Parameters<Parameters<PrismaService['db']['transaction']>[0]>[0];

@Injectable()
export class PlatformAnalyticsRepository {
  private readonly logger = new Logger(PlatformAnalyticsRepository.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PlatformRepository) private readonly platform: PlatformRepository,
  ) {}

  /**
   * [at] fixes a historical cutoff. Without it the cutoff is the database's
   * own clock when this snapshot is taken (OD-221): `createdAt` is written
   * by PostgreSQL, so an application-server clock that lags it (measured 1-5 ms
   * on Windows; seconds across hosts) would drop companies created just before
   * the request.
   */
  async overview(actor: TokenPayload, at?: Temporal.Instant) {
    const raw = this.prisma.db.raw;

    return this.prisma.db.transaction(async tx => {
      // Both sections see the same committed companies and use the same creation cutoff.
      await tx.execute(raw.sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`.affectedCount().build());
      const now = at ?? await this.databaseNow(tx);
      const asOf = now.toString();
      const currentMonth = Temporal.PlainDate.from(businessDate(now)).with({ day: 1 });
      const firstMonth = currentMonth.subtract({ months: 11 }).toString();
      const from = businessDayStart(firstMonth).toString();
      await this.platform.identity(actor, tx);
      const registrations = await this.readSection(tx, 'registrations', async () => {
        const months = await tx.query(raw.sql`
          WITH months AS (
            SELECT ${firstMonth}::date + n * interval '1 month' AS month
            FROM generate_series(0, 11) AS n
          ), counts AS (
            SELECT date_trunc('month', "createdAt" AT TIME ZONE ${BUSINESS_TIME_ZONE}) AS month,
              count(*)::int AS count
            FROM companies
            WHERE "createdAt" >= ${from}::timestamptz AND "createdAt" <= ${asOf}::timestamptz
            GROUP BY 1
          )
          SELECT to_char(months.month, 'YYYY-MM') AS month, coalesce(counts.count, 0)::int AS count,
            months.month = ${currentMonth.toString()}::date AS partial
          FROM months LEFT JOIN counts USING (month)
          ORDER BY months.month
        `.returnsRow({ month: 'pg/text@1', count: 'pg/int4@1', partial: 'pg/bool@1' }).build());
        return { months };
      });
      const assignedPlans = await this.readSection(tx, 'assignedPlans', async () => {
        const groups = await tx.query(raw.sql`
          WITH counts AS (
            SELECT assigned."planId", count(*)::int AS count
            FROM companies c
            LEFT JOIN platform_plan_versions assigned ON assigned.id = c."platformPlanVersionId"
            WHERE c."createdAt" <= ${asOf}::timestamptz
            GROUP BY assigned."planId"
          )
          SELECT counts."planId", current."nameEn", current."nameAr", p.status::text AS status,
            coalesce(p."systemKey" = 'LEGACY', false) AS legacy, counts.count
          FROM counts
          LEFT JOIN platform_plans p ON p.id = counts."planId"
          LEFT JOIN platform_plan_versions current ON current."planId" = p.id AND current.version = p."currentVersion"
          ORDER BY counts.count DESC, counts."planId" NULLS LAST
        `.returnsRow({
          planId: { codecId: 'pg/text@1', nullable: true },
          nameEn: { codecId: 'pg/text@1', nullable: true },
          nameAr: { codecId: 'pg/text@1', nullable: true },
          status: { codecId: 'pg/text@1', nullable: true },
          legacy: 'pg/bool@1',
          count: 'pg/int4@1',
        }).build());
        if (groups.some(group => group.planId !== null && (!group.nameEn || !group.nameAr || !group.status))) {
          throw new Error('Assigned plan metadata is incomplete');
        }
        return { total: groups.reduce((sum, group) => sum + group.count, 0), groups };
      });
      if (registrations.status === 'unavailable' && assignedPlans.status === 'unavailable') {
        throw new ServiceUnavailableException('Platform analytics unavailable');
      }
      return { timeZone: BUSINESS_TIME_ZONE, asOf, registrations, assignedPlans };
    }).catch((error: unknown) => {
      if (error instanceof HttpException) throw error;
      this.logger.warn('Platform Overview analytics snapshot unavailable');
      throw new ServiceUnavailableException('Platform analytics unavailable');
    });
  }

  /** PostgreSQL's clock, read in the statement that takes the snapshot: never before the
   *  start of a transaction whose rows this snapshot can see. */
  private async databaseNow(tx: Transaction): Promise<Temporal.Instant> {
    const [row] = await tx.query(this.prisma.db.raw.sql`
      SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS now
    `.returnsRow({ now: 'pg/text@1' }).build());
    if (!row) throw new Error('Database clock unavailable');
    return Temporal.Instant.from(row.now);
  }

  private async readSection<T extends object>(
    tx: Transaction,
    name: 'registrations' | 'assignedPlans',
    query: () => Promise<T>,
  ): Promise<({ status: 'ready' } & T) | { status: 'unavailable' }> {
    const raw = this.prisma.db.raw;
    await tx.execute(raw.sql`SAVEPOINT overview_section`.affectedCount().build());
    let result: ({ status: 'ready' } & T) | { status: 'unavailable' };
    try {
      result = { ...await query(), status: 'ready' };
    } catch {
      await tx.execute(raw.sql`ROLLBACK TO SAVEPOINT overview_section`.affectedCount().build());
      this.logger.warn(`Platform Overview aggregate unavailable: ${name}`);
      result = { status: 'unavailable' };
    }
    await tx.execute(raw.sql`RELEASE SAVEPOINT overview_section`.affectedCount().build());
    return result;
  }
}

import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { normalizeDriverPhone } from './driver-phone.js';
import { Temporal } from 'temporal-polyfill';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockedFleetWrite } from '../vehicles/vehicles.repository.js';
import { endDriverSharing } from '../fleet/driver-sharing.js';
import type { FleetTrackingEvent } from '../fleet/fleet.types.js';
import type { DriverInputDto } from './dto/driver-input.dto.js';
import type { DriverCountsDto, ListDriversDto } from './dto/list-drivers.dto.js';
import type { DriverListGroup, DriverListRow, DriverRow } from './drivers.types.js';
import { normalizeLookupSearch } from '../parcels/lookup-search.js';
import { randomUUID } from 'node:crypto';
import { StoredFilesService } from '../files/stored-files.service.js';
import { IDENTITY_COLUMNS, writeIdentity, type IdentityOutcome } from './driver-identity-data.js';
import { hashNationalId, normalizeNationalId } from './national-id.js';
import { addBusinessDays } from '../../common/business-time.js';
import { todayBusinessDate } from './driver-license.js';
import type { LicenseFilter } from './dto/list-drivers.dto.js';

const NO_IDENTITY: IdentityOutcome = { warnings: [], replacedFiles: [], emailConfirmation: null };

/** Name term folded like normalizeLookupSearch; phone digits without leading zeros. */
function driverSearch(search: string | undefined) {
  const term = normalizeLookupSearch(search ?? '');
  const digits = (search ?? '').replace(/\D/g, '').replace(/^0+/, '');
  return { term, phone: digits.length >= 3 ? digits : '' };
}

@Injectable()
export class DriversRepository {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    // Optional so callers that build the repository by hand keep working (no keys: identity off).
    @Optional() @Inject(StoredFilesService) files?: StoredFilesService,
  ) {
    this.files = files ?? new StoredFilesService(prisma);
  }
  private readonly files: StoredFilesService;

  /**
   * OD-241 list filter and exact ID search. The ID search hashes the typed
   * value with the company key and compares hashes; it never reads the cipher.
   */
  private identityFilters(companyId: string, search: string | undefined, license: LicenseFilter | undefined) {
    const id = normalizeNationalId(search ?? '');
    const idHash = id && this.files.available ? hashNationalId(this.files.keys.nationalIdHash, companyId, id) : '';
    const today = todayBusinessDate();
    return { idHash, license: license ?? '', today, in30: addBusinessDays(today, 30) };
  }

  async hasDuplicatePhone(
    companyId: string,
    phone: string,
    excludeId?: string,
  ): Promise<boolean> {
    const compact = phone.replace(/[ ()-]/g, '');
    let canonical: string;
    let local: string;
    try {
      canonical = normalizeDriverPhone(phone);
      const candidate = '0' + canonical.slice(4);
      local = normalizeDriverPhone(candidate) === canonical ? candidate : canonical;
    } catch (error: unknown) {
      if (!(error instanceof BadRequestException)) throw error;
      // Worker contacts support more than the mobile-login countries. Keep the
      // warning useful for those existing contacts without changing validation.
      canonical = compact.startsWith('00') ? '+' + compact.slice(2) : compact;
      local = canonical;
    }
    const international = canonical.startsWith('+')
      ? '00' + canonical.slice(1)
      : canonical;
    const excluded = excludeId ?? '';
    const rows = await this.prisma.db.runtime().query(
      this.prisma.db.raw.sql`
      SELECT EXISTS (
        SELECT 1 FROM public.workers
        WHERE "companyId" = ${companyId}
          AND id <> ${excluded}
          AND regexp_replace(phone, '[ ()-]', '', 'g') IN (${canonical}, ${international}, ${local}, ${compact})
      ) AS duplicate
    `
        .returnsRow({ duplicate: 'pg/bool@1' })
        .build(),
    );
    return rows[0].duplicate;
  }

  /**
   * UI-00 / OD-44 driver list. listDrivers() and counts() share the same company,
   * search and account-state flags, so each tab count equals its filtered list.
   * Search folds Arabic like normalizeLookupSearch on the name; a phone typed in
   * local form (0599...) matches stored digits. strpos keeps % and _ literal.
   * Workload counts open parcels the driver holds in this company.
   */
  async findPage(
    companyId: string,
    query: ListDriversDto,
  ): Promise<DriverListRow[]> {
    const { term, phone } = driverSearch(query.search);
    const f = this.identityFilters(companyId, query.search, query.licenseStatus);
    const group = query.group ?? '';
    const found = await this.prisma.db.runtime().query(
      this.prisma.db.raw.sql`WITH listed AS (SELECT w.id, w."fullName",
          w.status='SUSPENDED' AS suspended,
          NOT EXISTS (SELECT 1 FROM vehicles v WHERE v.id=w."vehicleId" AND v."companyId"=w."companyId") AS "noVehicle",
          EXISTS (SELECT 1 FROM driver_accounts a JOIN users u ON u.id=a."userId" AND u."companyId"=a."companyId"
            WHERE a."workerId"=w.id AND a."companyId"=w."companyId" AND u."isActive") AS "appActivated"
        FROM workers w WHERE w."companyId"=${companyId}
        AND (${term}='' OR strpos(lower(translate(regexp_replace(w."fullName", '[ؐ-ًؚ-ٰٟۖ-ۭـ]', '', 'g'), 'أإآةى', 'اااهي')), ${term})>0
          OR (${phone}<>'' AND strpos(regexp_replace(w.phone, '[^0-9]', '', 'g'), ${phone})>0)
          OR (${f.idHash}<>'' AND w."nationalIdHash"=${f.idHash}))
        AND (${f.license}=''
          OR (${f.license}='EXPIRED' AND w."licenseExpiresOn" < ${f.today})
          OR (${f.license}='INCOMPLETE' AND NOT COALESCE(w."licenseExpiresOn" < ${f.today}, false)
            AND (w."licenseGroups" IS NULL OR w."licenseExpiresOn" IS NULL OR w."licenseFrontFileId" IS NULL))
          OR (${f.license}='EXPIRING' AND w."licenseGroups" IS NOT NULL AND w."licenseFrontFileId" IS NOT NULL
            AND w."licenseExpiresOn" >= ${f.today} AND w."licenseExpiresOn" <= ${f.in30})
          OR (${f.license}='OK' AND w."licenseGroups" IS NOT NULL AND w."licenseFrontFileId" IS NOT NULL
            AND w."licenseExpiresOn" > ${f.in30})))
      SELECT l.id, l."appActivated",
        (SELECT count(*)::int FROM shipments s WHERE s."companyId"=${companyId} AND s."workerId"=l.id AND s.status='ASSIGNED') AS assigned,
        (SELECT count(*)::int FROM shipments s WHERE s."companyId"=${companyId} AND s."workerId"=l.id AND s.status='OUT_FOR_DELIVERY') AS "outForDelivery"
      FROM listed l WHERE ${group}=''
        OR (${group}='ACTIVE' AND NOT l.suspended) OR (${group}='SUSPENDED' AND l.suspended)
        OR (${group}='NO_VEHICLE' AND l."noVehicle") OR (${group}='APP_NOT_ACTIVATED' AND NOT l."appActivated")
      ORDER BY l."fullName" ASC, l.id ASC LIMIT ${query.pageSize + 1} OFFSET ${(query.page - 1) * query.pageSize}`
        .returnsRow({ id: 'pg/text@1', appActivated: 'pg/bool@1', assigned: 'pg/int4@1', outForDelivery: 'pg/int4@1' })
        .build(),
    );
    if (!found.length) return [];
    const rows = await this.prisma.Worker.where({ companyId })
      .where((worker) => worker.id.in(found.map((row) => row.id)))
      .select('id', 'fullName', 'phone', 'status', ...IDENTITY_COLUMNS)
      .include('vehicle', (vehicle) =>
        vehicle
          .where({ companyId })
          .select(
            'id',
            'companyId',
            'type',
            'plateNumber',
            'manufacturer',
            'model',
          ),
      )
      .all();
    const byId = new Map(rows.map((row) => [row.id, row]));
    return found.flatMap(({ id, appActivated, assigned, outForDelivery }) => {
      const row = byId.get(id);
      return row ? [{ ...row, appActivated, assigned, outForDelivery }] : [];
    });
  }

  /** OD-44 tab counts with the same company, search and flags as findPage(). */
  async counts(
    companyId: string,
    query: DriverCountsDto,
  ): Promise<{ total: number; counts: Record<DriverListGroup, number> }> {
    const { term, phone } = driverSearch(query.search);
    const f = this.identityFilters(companyId, query.search, query.licenseStatus);
    const rows = await this.prisma.db.runtime().query(
      this.prisma.db.raw.sql`WITH listed AS (SELECT w.id, w."fullName",
          w.status='SUSPENDED' AS suspended,
          NOT EXISTS (SELECT 1 FROM vehicles v WHERE v.id=w."vehicleId" AND v."companyId"=w."companyId") AS "noVehicle",
          EXISTS (SELECT 1 FROM driver_accounts a JOIN users u ON u.id=a."userId" AND u."companyId"=a."companyId"
            WHERE a."workerId"=w.id AND a."companyId"=w."companyId" AND u."isActive") AS "appActivated"
        FROM workers w WHERE w."companyId"=${companyId}
        AND (${term}='' OR strpos(lower(translate(regexp_replace(w."fullName", '[ؐ-ًؚ-ٰٟۖ-ۭـ]', '', 'g'), 'أإآةى', 'اااهي')), ${term})>0
          OR (${phone}<>'' AND strpos(regexp_replace(w.phone, '[^0-9]', '', 'g'), ${phone})>0)
          OR (${f.idHash}<>'' AND w."nationalIdHash"=${f.idHash}))
        AND (${f.license}=''
          OR (${f.license}='EXPIRED' AND w."licenseExpiresOn" < ${f.today})
          OR (${f.license}='INCOMPLETE' AND NOT COALESCE(w."licenseExpiresOn" < ${f.today}, false)
            AND (w."licenseGroups" IS NULL OR w."licenseExpiresOn" IS NULL OR w."licenseFrontFileId" IS NULL))
          OR (${f.license}='EXPIRING' AND w."licenseGroups" IS NOT NULL AND w."licenseFrontFileId" IS NOT NULL
            AND w."licenseExpiresOn" >= ${f.today} AND w."licenseExpiresOn" <= ${f.in30})
          OR (${f.license}='OK' AND w."licenseGroups" IS NOT NULL AND w."licenseFrontFileId" IS NOT NULL
            AND w."licenseExpiresOn" > ${f.in30})))
      SELECT count(*)::int AS total,
        count(*) FILTER (WHERE NOT suspended)::int AS active,
        count(*) FILTER (WHERE suspended)::int AS suspended,
        count(*) FILTER (WHERE "noVehicle")::int AS "noVehicle",
        count(*) FILTER (WHERE NOT "appActivated")::int AS "appNotActivated"
      FROM listed`
        .returnsRow({ total: 'pg/int4@1', active: 'pg/int4@1', suspended: 'pg/int4@1', noVehicle: 'pg/int4@1', appNotActivated: 'pg/int4@1' })
        .build(),
    );
    const row = rows[0];
    return {
      total: row.total,
      counts: {
        ACTIVE: row.active,
        SUSPENDED: row.suspended,
        NO_VEHICLE: row.noVehicle,
        APP_NOT_ACTIVATED: row.appNotActivated,
      },
    };
  }

  async findOne(companyId: string, id: string): Promise<DriverRow | null> {
    return this.prisma.Worker.where({ companyId, id })
      .select('id', 'fullName', 'phone', 'status', ...IDENTITY_COLUMNS)
      .include('vehicle', (vehicle) =>
        vehicle
          .where({ companyId })
          .select(
            'id',
            'companyId',
            'type',
            'plateNumber',
            'manufacturer',
            'model',
          ),
      )
      .first();
  }

  // Writes reuse the fleet lock order (company, then actor) so identity and
  // tenant state are re-verified inside the transaction that performs them.
  async create(actor: TokenPayload, input: DriverInputDto): Promise<string> {
    return (await this.createDriver(actor, input)).id;
  }

  /** OD-239: create with the identity outcome (warnings, files, email confirmation). */
  async createDriver(actor: TokenPayload, input: DriverInputDto): Promise<{ id: string; outcome: IdentityOutcome }> {
    return lockedFleetWrite(
      this.prisma,
      actor,
      'driver.create',
      async (tx, companyId) => {
        // OD-239: the id is chosen first so the national ID can be sealed to it.
        const id = randomUUID();
        await tx.orm.public.Worker.create({
          id,
          companyId,
          fullName: input.name,
          phone: input.phone,
          status: 'OFFLINE',
        });
        // Without `identity` this is the original create (old clients), unchanged.
        const outcome = input.identity
          ? await writeIdentity(tx, this.files, companyId, id, null, input.identity, 'create')
          : NO_IDENTITY;
        return { id, outcome };
      },
      'manageDrivers',
    );
  }

  async update(
    actor: TokenPayload,
    id: string,
    input: DriverInputDto,
  ): Promise<void> {
    await this.updateDriver(actor, id, input);
  }

  async updateDriver(
    actor: TokenPayload,
    id: string,
    input: DriverInputDto,
  ): Promise<IdentityOutcome> {
    return lockedFleetWrite(
      this.prisma,
      actor,
      'driver.edit',
      async (tx, companyId) => {
        const worker = await this.lockDriver(tx, id, companyId);
        const account = await tx.orm.public.DriverAccount.where({ companyId, workerId: id }).include('user', user => user.select('isActive')).first();
        if (account && normalizeDriverPhone(input.phone) !== account.phone && account.user?.isActive)
          throw new ConflictException('Revoke driver access before changing the login phone');
        if (worker.phone !== input.phone) await tx.orm.public.DriverInvitation.where({ companyId, workerId: id }).where(i => i.acceptedAt.isNull()).where(i => i.revokedAt.isNull()).update({ revokedAt: Temporal.Now.instant() });
        await tx.orm.public.Worker.where({ id, companyId }).update({
          fullName: input.name,
          phone: input.phone,
        });
        if (!input.identity) return NO_IDENTITY;
        const current = await tx.orm.public.Worker.where({ id, companyId })
          .select('licenseFrontFileId', 'licenseBackFileId', 'email')
          .first();
        return writeIdentity(tx, this.files, companyId, id, current, input.identity, 'update');
      },
      'manageDrivers',
    );
  }

  // Suspension is an administrative override. Reactivation returns the driver
  // to OFFLINE; ACTIVE and ON_BREAK are operational states the driver sets.
  async setSuspended(
    actor: TokenPayload,
    id: string,
    suspended: boolean,
    reason?: string,
  ): Promise<FleetTrackingEvent | null> {
    return lockedFleetWrite(
      this.prisma,
      actor,
      'driver.suspension',
      async (tx, companyId) => {
        const driver = await this.lockDriver(tx, id, companyId);
        if ((suspended && !reason?.trim()) || (reason !== undefined && (!reason.trim() || reason.length > 500)))
          throw new BadRequestException('A documented suspension reason is required (1 to 500 characters)');
        if (suspended === (driver.status === 'SUSPENDED')) return null;
        await tx.orm.public.Worker.where({ id, companyId }).update({
          status: suspended ? 'SUSPENDED' : 'OFFLINE',
        });
        await tx.orm.public.DriverAccessEvent.create({ companyId, workerId: id, actorId: actor.sub,
          action: suspended ? 'DRIVER_SUSPENDED' : 'DRIVER_REACTIVATED',
          details: { previousStatus: driver.status, reason: reason?.trim() ?? null } });
        // OD-139: suspension ends sharing and clears the live point.
        return suspended ? endDriverSharing(tx, companyId, id) : null;
      },
      'manageDrivers',
    );
  }

  private async lockDriver(
    tx: Parameters<Parameters<typeof lockedFleetWrite>[3]>[0],
    id: string,
    companyId: string,
  ) {
    await tx.execute(
      this.prisma.db.raw
        .sql`SELECT "id" FROM "workers" WHERE "id"=${id} AND "companyId"=${companyId} FOR UPDATE`
        .affectedCount()
        .build(),
    );
    const driver = await tx.orm.public.Worker.where({ id, companyId })
      .select('id', 'status', 'phone')
      .first();
    if (!driver) throw new NotFoundException('Driver not found');
    return driver;
  }
}

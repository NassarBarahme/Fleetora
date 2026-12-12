import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, or } from '@prisma/orm-postgres/orm-client';
import { Temporal } from 'temporal-polyfill';
import { businessDayEnd, businessDayStart } from '../../common/business-time.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { enterCompany } from '../companies/company-access.gate.js';
import { decodeCursor, encodeCursor, resolveDriver } from '../driver-inbox/driver-actor.js';
import { recordIncidentInbox } from '../driver-inbox/driver-inbox.js';
import { databaseConflict } from '../drivers/driver-parcel.service.js';
import { INCIDENT_PHOTO_LIMITS } from '../files/document-photo.policy.js';
import { StoredFilesService } from '../files/stored-files.service.js';
import { assertRevision, company } from '../parcels/parcel-domain.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockedFleetWrite } from '../vehicles/vehicles.repository.js';
import type { CreateIncidentDto, IncidentStatusDto, StaffIncidentListDto } from './incident.dto.js';
import { IncidentRateLimiter } from './incident-rate-limiter.js';
import {
  assertIncidentTransition,
  incidentDescription,
  incidentInjuries,
  incidentLocation,
  incidentOccurredAt,
  incidentRetentionDays,
  MAX_INCIDENT_PHOTOS,
} from './incident-rules.js';
import { tooManyPhotos, type UploadedIncidentPhoto } from './incident-upload.interceptor.js';

const KEY = /^[A-Za-z0-9_-]{16,100}$/;
export const INCIDENT_PAGE = 25;

type Db = PrismaService['db'];
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type ReportQuery = ReturnType<PrismaService['db']['orm']['public']['IncidentReport']['where']>;
type ReportRow = NonNullable<Awaited<ReturnType<PrismaService['db']['orm']['public']['IncidentReport']['first']>>>;

/**
 * OD-245/OD-246: incident reports. A driver reports and reads his own reports
 * (also while suspended, a safety matter); COMPANY_ADMIN and OPERATIONS
 * review them, read the photos (audited) and keep internal notes the driver
 * never sees. Company and driver always come from the session.
 */
@Injectable()
export class IncidentsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(StoredFilesService) private readonly files: StoredFilesService,
    @Inject(IncidentRateLimiter) private readonly limiter: IncidentRateLimiter,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  private get orm() {
    return this.prisma.db.orm.public;
  }

  // ---------------------------------------------------------------- driver

  async create(
    actor: TokenPayload,
    input: CreateIncidentDto,
    photos: UploadedIncidentPhoto[] | undefined,
    idempotencyKey: string | undefined,
  ) {
    const driver = await resolveDriver(this.prisma, actor);
    if (!idempotencyKey || !KEY.test(idempotencyKey))
      throw new BadRequestException({ message: 'An Idempotency-Key header is required', code: 'INCIDENT_KEY_REQUIRED' });
    const files = photos ?? [];
    if (files.length > MAX_INCIDENT_PHOTOS) throw tooManyPhotos();
    const now = Temporal.Now.instant();
    const description = incidentDescription(input.description);
    const occurredAt = incidentOccurredAt(input.occurredAt, now);
    const injuries = incidentInjuries(input.type, input.injuries);
    const location = incidentLocation(input.latitude, input.longitude);
    const payloadHash = createHash('sha256')
      .update(
        JSON.stringify({
          type: input.type,
          description,
          occurredAt: input.occurredAt?.trim() || null,
          parcelId: input.parcelId ?? null,
          injuries,
          location,
          photos: files.map((file) => createHash('sha256').update(file.buffer).digest('hex')),
        }),
      )
      .digest('hex');
    // A replay is answered before anything counts or is stored.
    const replay = await this.replayOf(driver.companyId, driver.userId, idempotencyKey, payloadHash);
    if (replay) return replay;
    this.limiter.take(driver.workerId);
    const stored: string[] = [];
    try {
      for (const file of files)
        stored.push(
          (await this.files.upload(driver.companyId, actor.sub, 'INCIDENT_PHOTO', file.buffer, file.mimetype, INCIDENT_PHOTO_LIMITS)).id,
        );
      const id = await this.prisma.db.transaction(async (tx) => {
        const gate = await enterCompany(this.prisma, tx, driver.companyId, 'inflight', {
          tokenVersion: actor.companyVersion ?? 0,
          audience: 'driver',
        });
        if (!gate.decision.allowed) throw new UnauthorizedException();
        const workerId = await this.lockReporter(tx, actor, driver.companyId);
        const previous = await tx.orm.public.IncidentReport.where({
          companyId: driver.companyId,
          reporterId: actor.sub,
          idempotencyKey,
        }).first();
        if (previous) {
          if (previous.payloadHash !== payloadHash) throw keyReused();
          return { replayed: true, reportId: previous.id };
        }
        if (input.parcelId && !(await this.parcelOfDriver(tx, driver.companyId, workerId, input.parcelId)))
          throw new NotFoundException({ message: 'Parcel not found', code: 'PARCEL_NOT_FOUND' });
        // One reference at a time per company.
        await tx.execute(
          this.prisma.db.raw
            .sql`SELECT pg_advisory_xact_lock(hashtext(${`incident-reference:${driver.companyId}`}))`
            .affectedCount()
            .build(),
        );
        const last = await tx.orm.public.IncidentReport.where({ companyId: driver.companyId })
          .orderBy([(r) => r.reference.desc()])
          .select('reference')
          .first();
        const report = await tx.orm.public.IncidentReport.create({
          companyId: driver.companyId,
          workerId,
          reporterId: actor.sub,
          reference: (last?.reference ?? 0) + 1,
          type: input.type,
          description,
          occurredAt,
          shipmentId: input.parcelId ?? null,
          injuries,
          latitude: location?.latitude ?? null,
          longitude: location?.longitude ?? null,
          idempotencyKey,
          payloadHash,
        });
        for (const [index, fileId] of stored.entries()) {
          await this.files.attach(tx, driver.companyId, fileId, ['INCIDENT_PHOTO'], actor.sub);
          await tx.orm.public.IncidentPhoto.create({
            companyId: driver.companyId,
            reportId: report.id,
            fileId,
            position: index + 1,
          });
        }
        await tx.orm.public.IncidentEvent.create({
          companyId: driver.companyId,
          reportId: report.id,
          kind: 'CREATED',
          actorId: actor.sub,
          fromStatus: null,
          toStatus: 'NEW',
        });
        return { replayed: false, reportId: report.id };
      });
      // A concurrent replay won: the photos uploaded for this attempt go.
      if (id.replayed) await this.removeAll(driver.companyId, stored);
      return this.driverView(driver.companyId, id.reportId);
    } catch (error: unknown) {
      // Nothing uploaded stays behind when the report was not saved.
      await this.removeAll(driver.companyId, stored);
      if (error instanceof HttpException) throw error;
      if (databaseConflict(error)) {
        const again = await this.replayOf(driver.companyId, driver.userId, idempotencyKey, payloadHash);
        if (again) return again;
        throw new ConflictException({ message: 'Record changed. Reload before retrying', code: 'REVISION_CONFLICT' });
      }
      throw new InternalServerErrorException('Operation could not be completed', { cause: error });
    }
  }

  private async replayOf(companyId: string, reporterId: string, idempotencyKey: string, payloadHash: string) {
    const previous = await this.orm.IncidentReport.where({ companyId, reporterId, idempotencyKey }).first();
    if (!previous) return null;
    if (previous.payloadHash !== payloadHash) throw keyReused();
    return this.driverView(companyId, previous.id);
  }

  private async removeAll(companyId: string, fileIds: string[]) {
    for (const fileId of fileIds) await this.files.remove(companyId, fileId).catch(() => undefined);
  }

  /** The persisted driver, locked; active, same session; suspended allowed (OD-246). */
  private async lockReporter(tx: Tx, actor: TokenPayload, companyId: string) {
    await tx.execute(
      this.prisma.db.raw.sql`SELECT "id" FROM "users" WHERE "id"=${actor.sub} FOR UPDATE`.affectedCount().build(),
    );
    const user = await tx.orm.public.User.where({ id: actor.sub })
      .select('role', 'companyId', 'isActive', 'authVersion')
      .first();
    if (!user?.isActive || user.role !== 'DRIVER' || user.companyId !== companyId || user.authVersion !== actor.sessionVersion)
      throw new UnauthorizedException();
    const account = await tx.orm.public.DriverAccount.where({ userId: actor.sub, companyId }).select('workerId').first();
    const worker = account
      ? await tx.orm.public.Worker.where({ id: account.workerId, companyId }).select('id', 'offboardedAt').first()
      : null;
    if (!worker) throw new UnauthorizedException();
    if (worker.offboardedAt) throw new ForbiddenException({ message: 'Driver offboarded', code: 'DRIVER_OFFBOARDED' });
    return worker.id;
  }

  /** A parcel assigned to this driver now or at any time before. */
  private async parcelOfDriver(tx: Tx, companyId: string, workerId: string, parcelId: string) {
    const parcel = await tx.orm.public.Shipment.where({ id: parcelId, companyId }).select('id', 'workerId').first();
    if (!parcel) return false;
    if (parcel.workerId === workerId) return true;
    const past = await tx.orm.public.ShipmentHistory.where({ shipmentId: parcel.id })
      .where((h) => or(h.newWorkerId.eq(workerId), h.oldWorkerId.eq(workerId)))
      .select('id')
      .first();
    return !!past;
  }

  async driverList(actor: TokenPayload, cursor: string | undefined) {
    const driver = await resolveDriver(this.prisma, actor);
    const rows = await this.page(
      this.orm.IncidentReport.where({ companyId: driver.companyId, workerId: driver.workerId }),
      cursor,
    );
    return {
      items: rows.items.map((row) => ({
        id: row.id,
        reference: row.reference,
        type: row.type,
        status: row.status,
        occurredAt: row.occurredAt.toString(),
        createdAt: row.createdAt.toString(),
      })),
      nextCursor: rows.nextCursor,
    };
  }

  async driverGet(actor: TokenPayload, id: string) {
    const driver = await resolveDriver(this.prisma, actor);
    const report = await this.orm.IncidentReport.where({ id, companyId: driver.companyId, workerId: driver.workerId }).first();
    // Another driver's or company's report looks exactly like a missing one.
    if (!report) throw notFound();
    return this.driverView(driver.companyId, report.id);
  }

  /** What the driver may see: never notes, the handler or other staff details. */
  private async driverView(companyId: string, id: string) {
    const report = await this.orm.IncidentReport.where({ id, companyId }).first();
    if (!report) throw notFound();
    const [photos, events, parcel] = await Promise.all([
      this.orm.IncidentPhoto.where({ companyId, reportId: id }).select('id').all(),
      this.orm.IncidentEvent.where({ companyId, reportId: id })
        .where((e) => e.kind.in(['CREATED', 'STATUS_CHANGED']))
        .orderBy([(e) => e.createdAt.asc()])
        .all(),
      report.shipmentId
        ? this.orm.Shipment.where({ id: report.shipmentId, companyId }).select('trackingNumber').first()
        : null,
    ]);
    return {
      id: report.id,
      reference: report.reference,
      type: report.type,
      description: report.description,
      occurredAt: report.occurredAt.toString(),
      createdAt: report.createdAt.toString(),
      status: report.status,
      injuries: report.injuries,
      parcel: report.shipmentId ? { trackingNumber: parcel?.trackingNumber ?? null } : null,
      photoCount: photos.length,
      statusHistory: events.map((event) => ({
        from: event.fromStatus,
        to: event.toStatus,
        at: event.createdAt.toString(),
      })),
    };
  }

  private async page(query: ReportQuery, cursor: string | undefined) {
    const after = decodeCursor(cursor);
    if (cursor && !after) throw new BadRequestException({ message: 'The cursor is not valid', code: 'CURSOR_INVALID' });
    const scoped = after
      ? query.where((r) => or(r.createdAt.lt(after.createdAt), and(r.createdAt.eq(after.createdAt), r.id.lt(after.id))))
      : query;
    const rows = await scoped
      .orderBy([(r) => r.createdAt.desc(), (r) => r.id.desc()])
      .limit(INCIDENT_PAGE + 1)
      .all();
    const items = rows.slice(0, INCIDENT_PAGE);
    const last = items.at(-1);
    return {
      items,
      nextCursor: rows.length > INCIDENT_PAGE && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  }

  // ----------------------------------------------------------------- staff

  async staffList(actor: TokenPayload, filters: StaffIncidentListDto) {
    const companyId = company(actor, 'manageIncidents');
    let query = this.orm.IncidentReport.where({ companyId });
    if (filters.status) query = query.where({ status: filters.status });
    if (filters.type) query = query.where({ type: filters.type });
    if (filters.workerId) query = query.where({ workerId: filters.workerId });
    if (filters.parcelId) query = query.where({ shipmentId: filters.parcelId });
    if (filters.injuries !== undefined) query = query.where({ injuries: filters.injuries });
    if (filters.from) {
      const from = instantOf(filters.from, 'start');
      query = query.where((r) => r.occurredAt.gte(from));
    }
    if (filters.to) {
      const to = instantOf(filters.to, 'end');
      query = query.where((r) => r.occurredAt.lte(to));
    }
    const rows = await this.page(query, filters.cursor);
    const ids = rows.items.map((row) => row.id);
    const workerIds = [...new Set(rows.items.map((row) => row.workerId))];
    const parcelIds = [...new Set(rows.items.map((row) => row.shipmentId).filter((id): id is string => !!id))];
    const [workers, parcels, photos] = await Promise.all([
      workerIds.length
        ? this.orm.Worker.where({ companyId }).where((w) => w.id.in(workerIds)).select('id', 'fullName').all()
        : [],
      parcelIds.length
        ? this.orm.Shipment.where({ companyId }).where((s) => s.id.in(parcelIds)).select('id', 'trackingNumber').all()
        : [],
      ids.length ? this.orm.IncidentPhoto.where({ companyId }).where((p) => p.reportId.in(ids)).select('reportId').all() : [],
    ]);
    const names = new Map(workers.map((w) => [w.id, w.fullName]));
    const numbers = new Map(parcels.map((p) => [p.id, p.trackingNumber]));
    return {
      items: rows.items.map((row) => ({
        id: row.id,
        reference: row.reference,
        type: row.type,
        status: row.status,
        occurredAt: row.occurredAt.toString(),
        createdAt: row.createdAt.toString(),
        injuries: row.injuries,
        driver: { id: row.workerId, name: names.get(row.workerId) ?? null },
        parcel: row.shipmentId ? { id: row.shipmentId, trackingNumber: numbers.get(row.shipmentId) ?? null } : null,
        photoCount: photos.filter((p) => p.reportId === row.id).length,
      })),
      nextCursor: rows.nextCursor,
    };
  }

  /** Counts per status for the navigation badge. */
  async staffCounts(actor: TokenPayload) {
    const companyId = company(actor, 'manageIncidents');
    const rows = await this.prisma.db.runtime().query(
      this.prisma.db.raw.sql`SELECT status, count(*)::int AS total FROM incident_reports
        WHERE "companyId"=${companyId} GROUP BY status`
        .returnsRow({ status: 'pg/text@1', total: 'pg/int4@1' })
        .build(),
    );
    const counts = { NEW: 0, UNDER_REVIEW: 0, RESOLVED: 0 };
    for (const row of rows) if (row.status in counts) counts[row.status as keyof typeof counts] = row.total;
    return counts;
  }

  async staffGet(actor: TokenPayload, id: string) {
    const companyId = company(actor, 'manageIncidents');
    const report = await this.orm.IncidentReport.where({ id, companyId }).first();
    if (!report) throw notFound();
    return this.staffView(companyId, report);
  }

  private async staffView(companyId: string, report: ReportRow) {
    const [photos, events, notes, worker, parcel] = await Promise.all([
      this.orm.IncidentPhoto.where({ companyId, reportId: report.id }).orderBy([(p) => p.position.asc()]).all(),
      this.orm.IncidentEvent.where({ companyId, reportId: report.id }).orderBy([(e) => e.createdAt.asc()]).all(),
      this.orm.IncidentNote.where({ companyId, reportId: report.id }).orderBy([(n) => n.createdAt.asc()]).all(),
      this.orm.Worker.where({ id: report.workerId, companyId }).select('id', 'fullName').first(),
      report.shipmentId
        ? this.orm.Shipment.where({ id: report.shipmentId, companyId }).select('id', 'trackingNumber').first()
        : null,
    ]);
    const actorIds = [
      ...new Set([
        ...events.map((e) => e.actorId),
        ...notes.map((n) => n.actorId),
        report.handlerId,
      ].filter((v): v is string => !!v)),
    ];
    const users = actorIds.length
      ? await this.orm.User.where({ companyId }).where((u) => u.id.in(actorIds)).select('id', 'fullName').all()
      : [];
    const name = (userId: string | null) =>
      userId ? { id: userId, name: users.find((u) => u.id === userId)?.fullName ?? null } : null;
    return {
      id: report.id,
      reference: report.reference,
      revision: report.revision,
      type: report.type,
      description: report.description,
      occurredAt: report.occurredAt.toString(),
      createdAt: report.createdAt.toString(),
      status: report.status,
      injuries: report.injuries,
      location: report.latitude === null || report.longitude === null ? null : { latitude: report.latitude, longitude: report.longitude },
      driver: { id: report.workerId, name: worker?.fullName ?? null },
      parcel: report.shipmentId ? { id: report.shipmentId, trackingNumber: parcel?.trackingNumber ?? null } : null,
      handler: name(report.handlerId),
      photos: photos.map((p) => ({ id: p.id, position: p.position })),
      photosPurgedAt: report.photosPurgedAt?.toString() ?? null,
      history: events.map((e) => ({
        kind: e.kind,
        from: e.fromStatus,
        to: e.toStatus,
        actor: name(e.actorId),
        at: e.createdAt.toString(),
      })),
      notes: notes.map((n) => ({ id: n.id, body: n.body, actor: name(n.actorId), at: n.createdAt.toString() })),
    };
  }

  /** The decrypted photo; every view is audited (ids only). */
  async staffPhoto(actor: TokenPayload, reportId: string, photoId: string) {
    const companyId = company(actor, 'manageIncidents');
    const report = await this.orm.IncidentReport.where({ id: reportId, companyId }).select('id', 'workerId').first();
    const photo = report ? await this.orm.IncidentPhoto.where({ id: photoId, companyId, reportId }).first() : null;
    if (!report || !photo) throw new NotFoundException({ message: 'Photo not found', code: 'PHOTO_NOT_FOUND' });
    const bytes = await this.files.read(companyId, photo.fileId, ['INCIDENT_PHOTO']);
    await this.orm.DriverAccessEvent.create({
      companyId,
      workerId: report.workerId,
      actorId: actor.sub,
      action: 'INCIDENT_PHOTO_VIEWED',
      details: { reportId, photoId },
    });
    return bytes;
  }

  async changeStatus(actor: TokenPayload, id: string, input: IncidentStatusDto) {
    const companyId = await lockedFleetWrite(
      this.prisma,
      actor,
      'inflight',
      async (tx, companyId) => {
        const report = await tx.orm.public.IncidentReport.where({ id, companyId }).first();
        if (!report) throw notFound();
        assertRevision(report.revision, input.revision);
        assertIncidentTransition(report.status, input.status, input.note);
        const updated = await tx.orm.public.IncidentReport.where({ id, companyId, revision: report.revision }).update({
          status: input.status,
          revision: report.revision + 1,
          updatedAt: Temporal.Now.instant(),
          ...(input.status === 'UNDER_REVIEW' ? { handlerId: actor.sub } : {}),
        });
        if (!updated) throw new ConflictException('Record changed. Reload before retrying');
        await tx.orm.public.IncidentEvent.create({
          companyId,
          reportId: id,
          kind: 'STATUS_CHANGED',
          actorId: actor.sub,
          fromStatus: report.status,
          toStatus: input.status,
        });
        if (input.note) await tx.orm.public.IncidentNote.create({ companyId, reportId: id, actorId: actor.sub, body: input.note });
        // OD-247: the reporting driver hears about it, in the same transaction.
        await recordIncidentInbox(tx, { ...report, status: input.status });
        return companyId;
      },
      'manageIncidents',
    );
    return this.staffGet({ ...actor, orgId: companyId }, id);
  }

  async addNote(actor: TokenPayload, id: string, body: string) {
    await lockedFleetWrite(
      this.prisma,
      actor,
      'inflight',
      async (tx, companyId) => {
        const report = await tx.orm.public.IncidentReport.where({ id, companyId }).select('id').first();
        if (!report) throw notFound();
        await tx.orm.public.IncidentNote.create({ companyId, reportId: id, actorId: actor.sub, body });
      },
      'manageIncidents',
    );
    return this.staffGet(actor, id);
  }

  // ------------------------------------------------------------- retention

  /**
   * OD-248: photos of reports older than INCIDENT_RETENTION_DAYS are deleted
   * (bytes and photo rows); the report text stays with a PHOTOS_PURGED entry.
   * Idempotent.
   */
  async purge(now: Date = new Date()) {
    const days = incidentRetentionDays(this.config.get('INCIDENT_RETENTION_DAYS'));
    if (days === null) return { reports: 0, photos: 0 };
    const cutoff = Temporal.Instant.fromEpochMilliseconds(now.getTime() - days * 86_400_000);
    const due = await this.orm.IncidentReport.where((r) => r.photosPurgedAt.isNull())
      .where((r) => r.createdAt.lt(cutoff))
      .select('id', 'companyId')
      .all();
    let photos = 0;
    for (const report of due) {
      const rows = await this.orm.IncidentPhoto.where({ companyId: report.companyId, reportId: report.id }).all();
      for (const photo of rows) await this.files.remove(report.companyId, photo.fileId);
      photos += rows.length;
      await this.prisma.db.transaction(async (tx) => {
        const marked = await tx.orm.public.IncidentReport.where({ id: report.id, companyId: report.companyId })
          .where((r) => r.photosPurgedAt.isNull())
          .update({ photosPurgedAt: Temporal.Instant.fromEpochMilliseconds(now.getTime()) });
        if (!marked) return;
        await tx.orm.public.IncidentPhoto.where({ companyId: report.companyId, reportId: report.id }).deleteAll();
        await tx.orm.public.IncidentEvent.create({
          companyId: report.companyId,
          reportId: report.id,
          kind: 'PHOTOS_PURGED',
          actorId: null,
          fromStatus: null,
          toStatus: null,
        });
      });
    }
    return { reports: due.length, photos };
  }
}

const notFound = () => new NotFoundException({ message: 'Incident report not found', code: 'INCIDENT_NOT_FOUND' });
const keyReused = () =>
  new ConflictException({ message: 'This Idempotency-Key was used for another report', code: 'IDEMPOTENCY_KEY_REUSED' });

/** A filter bound: a full instant as given, or a calendar date's start or end in Asia/Hebron. */
function instantOf(value: string, edge: 'start' | 'end'): Temporal.Instant {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return edge === 'start' ? businessDayStart(value) : businessDayEnd(value);
  try {
    return Temporal.Instant.from(value);
  } catch {
    throw new BadRequestException({ message: 'Dates must include an offset', code: 'DATE_INVALID' });
  }
}

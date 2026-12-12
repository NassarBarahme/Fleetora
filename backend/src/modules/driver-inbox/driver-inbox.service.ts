import { Temporal } from 'temporal-polyfill';
import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, or } from '@prisma/orm-postgres/orm-client';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { decodeCursor, encodeCursor, resolveDriver } from './driver-actor.js';

export const INBOX_PAGE = 25;

/** DRIVER_NOTIFICATION_RETENTION_DAYS: default 30; empty or 0 keeps everything. */
export function notificationRetentionDays(value: unknown): number | null {
  if (value === undefined || value === null) return 30;
  const text = String(value).trim();
  if (text === '' || text === '0') return null;
  const days = Number(text);
  if (!Number.isInteger(days) || days < 0) throw new Error('DRIVER_NOTIFICATION_RETENTION_DAYS must be a whole number of days');
  return days;
}

/**
 * OD-247: the driver's inbox. Own entries only (company and driver from the
 * session, never from the request); suspended drivers may read and mark as
 * read. Entries carry parameters only.
 */
@Injectable()
export class DriverInboxService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  async list(actor: TokenPayload, cursor: string | undefined) {
    const { companyId, workerId } = await resolveDriver(this.prisma, actor);
    const after = decodeCursor(cursor);
    if (cursor && !after) throw new BadRequestException({ message: 'The cursor is not valid', code: 'CURSOR_INVALID' });
    let query = this.prisma.db.orm.public.DriverNotification.where({ companyId, workerId });
    if (after)
      query = query.where((n) =>
        or(n.createdAt.lt(after.createdAt), and(n.createdAt.eq(after.createdAt), n.id.lt(after.id))),
      );
    const rows = await query
      .orderBy([(n) => n.createdAt.desc(), (n) => n.id.desc()])
      .limit(INBOX_PAGE + 1)
      .all();
    const page = rows.slice(0, INBOX_PAGE);
    const last = page.at(-1);
    return {
      items: page.map((row) => ({
        id: row.id,
        type: row.type,
        parcel: row.parcelId ? { id: row.parcelId, trackingNumber: row.trackingNumber } : null,
        incident: row.incidentId
          ? { id: row.incidentId, reference: row.incidentReference, status: row.incidentStatus }
          : null,
        createdAt: row.createdAt.toString(),
        readAt: row.readAt?.toString() ?? null,
      })),
      nextCursor: rows.length > INBOX_PAGE && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  }

  /** One indexed count (companyId, workerId, readAt). */
  async unreadCount(actor: TokenPayload) {
    const { companyId, workerId } = await resolveDriver(this.prisma, actor);
    const [row] = await this.prisma.db.runtime().query(
      this.prisma.db.raw.sql`SELECT count(*)::int AS unread FROM driver_notifications
        WHERE "companyId"=${companyId} AND "workerId"=${workerId} AND "readAt" IS NULL`
        .returnsRow({ unread: 'pg/int4@1' })
        .build(),
    );
    return { unread: row?.unread ?? 0 };
  }

  /** Marks the given ids (up to 100) or all as read; ids of anyone else are ignored. */
  async markRead(actor: TokenPayload, input: { ids?: string[]; all?: boolean }) {
    const { companyId, workerId } = await resolveDriver(this.prisma, actor);
    const now = Temporal.Now.instant();
    let query = this.prisma.db.orm.public.DriverNotification.where({ companyId, workerId }).where((n) => n.readAt.isNull());
    if (!input.all) {
      const ids = input.ids ?? [];
      if (!ids.length) return { updated: 0 };
      query = query.where((n) => n.id.in(ids));
    }
    const rows = await query.updateAll({ readAt: now });
    return { updated: Array.isArray(rows) ? rows.length : Number(rows ?? 0) };
  }

  /** Idempotent retention purge; returns the number removed. */
  async purge(now: Date = new Date()) {
    const days = notificationRetentionDays(this.config.get('DRIVER_NOTIFICATION_RETENTION_DAYS'));
    if (days === null) return 0;
    const cutoff = Temporal.Instant.fromEpochMilliseconds(now.getTime() - days * 86_400_000);
    const removed = await this.prisma.db.orm.public.DriverNotification.where((n) => n.createdAt.lt(cutoff)).deleteAll();
    return Array.isArray(removed) ? removed.length : Number(removed ?? 0);
  }
}

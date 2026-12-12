import { Temporal } from 'temporal-polyfill';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { TokenPayload } from '../auth/token/token.payload.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/**
 * The signed-in driver from the persisted account: a non-driver token is 403
 * DRIVER_REQUIRED, a missing account 401, an offboarded driver 403. A
 * suspended driver passes (OD-118: these reads and the incident report are
 * not operational writes; OD-246).
 */
export async function resolveDriver(prisma: PrismaService, actor: TokenPayload) {
  if (actor.role !== 'DRIVER')
    throw new ForbiddenException({ message: 'Driver account required', code: 'DRIVER_REQUIRED' });
  if (!actor.orgId || !actor.sub) throw new UnauthorizedException();
  const account = await prisma.db.orm.public.DriverAccount.where({ userId: actor.sub, companyId: actor.orgId })
    .select('workerId')
    .first();
  const worker = account
    ? await prisma.db.orm.public.Worker.where({ id: account.workerId, companyId: actor.orgId })
        .select('id', 'offboardedAt', 'status')
        .first()
    : null;
  if (!worker) throw new UnauthorizedException();
  if (worker.offboardedAt) throw new ForbiddenException({ message: 'Driver offboarded', code: 'DRIVER_OFFBOARDED' });
  return { companyId: actor.orgId, userId: actor.sub, workerId: worker.id, suspended: worker.status === 'SUSPENDED' };
}

/** An opaque cursor of the last row of a page (newest first). */
export function encodeCursor(createdAt: { toString(): string }, id: string) {
  return Buffer.from(`${createdAt.toString()}|${id}`).toString('base64url');
}

export function decodeCursor(cursor: string | undefined): { createdAt: Temporal.Instant; id: string } | null {
  if (!cursor) return null;
  const [at, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  try {
    if (!at || !id || !/^[0-9a-f-]{36}$/.test(id)) throw new Error('cursor');
    return { createdAt: Temporal.Instant.from(at), id };
  } catch {
    return null;
  }
}

import { randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  FleetRepository,
  publicTracking,
  type FleetTransaction,
} from './fleet.repository.js';
import { FleetEvents } from './fleet-events.js';
import {
  type CompanyOperation,
  enterCompany,
} from '../companies/company-access.gate.js';
import { assertTelemetryOrder, validateTelemetry } from './telemetry-policy.js';
import { instantToMs } from '../../common/utils/temporal.js';

/**
 * Trusted adapter verifies signed, persisted driver identity; never request bodies.
 * `companyVersion` is the signed company access version from the token (OD-83).
 */
export interface DriverIdentityVerifier {
  verify(proof: unknown): Promise<{
    kind: 'driver';
    workerId: string;
    companyId: string;
    companyVersion: number;
  }>;
}
export const DRIVER_IDENTITY_VERIFIER = Symbol('DRIVER_IDENTITY_VERIFIER');
@Injectable()
export class UnconfiguredDriverIdentityVerifier implements DriverIdentityVerifier {
  async verify(): Promise<never> {
    throw new UnauthorizedException('Driver authentication is not configured');
  }
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** DRIVER_API_V1 §3.4: the session id is not this driver's active (or, to stop, current) session. */
const sharingNotActive = () =>
  new BadRequestException({
    message: 'Location sharing session is not active',
    code: 'SHARING_NOT_ACTIVE',
  });

@Injectable()
export class DriverTelemetryService {
  constructor(
    @Inject(FleetRepository) private readonly repository: FleetRepository,
    @Inject(FleetEvents) private readonly events: FleetEvents,
    @Inject(DRIVER_IDENTITY_VERIFIER)
    private readonly identity: DriverIdentityVerifier,
  ) {}
  private async write<T>(
    proof: unknown,
    access: CompanyOperation,
    allowSuspended: boolean,
    operation: (
      tx: FleetTransaction,
      workerId: string,
      companyId: string,
    ) => Promise<T>,
  ): Promise<T> {
    const actor = await this.identity.verify(proof);
    if (
      actor.kind !== 'driver' ||
      !uuid.test(actor.workerId) ||
      !uuid.test(actor.companyId)
    )
      throw new UnauthorizedException();
    const prisma = this.repository.prisma;
    return this.repository.available(() =>
      prisma.db.transaction(async (tx) => {
        // Same company-first order as vehicle assignments/deletion. Worker pinning
        // serializes sessions, samples and future driver reassignment/deletion.
        // OD-83: the signed company version is compared under the company lock.
        const gate = await enterCompany(prisma, tx, actor.companyId, access, {
          tokenVersion: actor.companyVersion,
          audience: 'driver',
        });
        await tx.execute(
          prisma.db.raw
            .sql`SELECT id FROM workers WHERE id=${actor.workerId} AND "companyId"=${actor.companyId} FOR UPDATE`
            .affectedCount()
            .build(),
        );
        const worker = await tx.orm.public.Worker.where({
          id: actor.workerId,
          companyId: actor.companyId,
        })
          .select('id', 'status', 'offboardedAt')
          .first();
        if (!gate.decision.allowed) throw new UnauthorizedException();
        // Driver access changes also lock this company. Recheck after taking the
        // lock so a verifier result cannot survive concurrent security revocation.
        const current = await this.identity.verify(proof);
        if (current.workerId !== actor.workerId || current.companyId !== actor.companyId) throw new UnauthorizedException();
        if (!worker) throw new NotFoundException('Driver not found');
        // OD-118: offboarded is fully denied; suspended is read-only, but may
        // still withdraw consent (stop sharing, DRIVER_API_V1 §3.4).
        if (worker.offboardedAt)
          throw new ForbiddenException({
            message: 'Driver offboarded',
            code: 'DRIVER_OFFBOARDED',
          });
        if (worker.status === 'SUSPENDED' && !allowSuspended)
          throw new ForbiddenException({
            message: 'Driver suspended',
            code: 'DRIVER_SUSPENDED',
          });
        return operation(tx, actor.workerId, actor.companyId);
      }),
    );
  }
  /**
   * OD-138: the signed-in driver's own sharing state, so an app that lost its
   * session id or revision can resume or stop. Read-only and unlocked; allowed
   * while suspended, 403 DRIVER_OFFBOARDED when offboarded (revoked is 401).
   * The session id is returned only to its driver and only while sharing.
   */
  async sharingState(proof: unknown) {
    const actor = await this.identity.verify(proof);
    const orm = this.repository.prisma.db.orm.public;
    const worker = await orm.Worker.where({
      id: actor.workerId,
      companyId: actor.companyId,
    })
      .select('offboardedAt')
      .first();
    if (!worker) throw new UnauthorizedException();
    if (worker.offboardedAt)
      throw new ForbiddenException({
        message: 'Driver offboarded',
        code: 'DRIVER_OFFBOARDED',
      });
    const row = await orm.DriverTrackingState.where({
      workerId: actor.workerId,
      companyId: actor.companyId,
    })
      .select('sharing', 'sharingSessionId', 'sharingStartedAt', 'revision')
      .first();
    if (!row?.sharing) return { sharing: false, revision: row?.revision ?? 0 };
    return {
      sharing: true,
      sessionId: row.sharingSessionId,
      revision: row.revision,
      startedAt: new Date(instantToMs(row.sharingStartedAt)).toISOString(),
    };
  }
  /** `input` is an untrusted request body: `{ consent: true, expectedRevision }` only. */
  async startSharing(proof: unknown, input: unknown) {
    const value: Record<string, unknown> =
      input && typeof input === 'object' ? Object.fromEntries(Object.entries(input)) : {};
    const expectedRevision = value.expectedRevision;
    if (
      value.consent !== true ||
      typeof expectedRevision !== 'number' ||
      !Number.isInteger(expectedRevision) ||
      expectedRevision < 0 ||
      expectedRevision >= 2147483646 ||
      Object.keys(value).some(
        (k) => !['consent', 'expectedRevision'].includes(k),
      )
    )
      throw new BadRequestException(
        'Explicit sharing consent and expected revision required',
      );
    const result = await this.write(proof, 'driver.location', false, async (tx, workerId, companyId) => {
      const old = await tx.orm.public.DriverTrackingState.where({
        workerId,
        companyId,
      }).first();
      if ((old?.revision ?? 0) !== expectedRevision)
        throw new ConflictException({
          message: 'Record changed. Reload before retrying',
          code: 'REVISION_CONFLICT',
        });
      if (old?.sharing)
        throw new ConflictException({
          message: 'Location sharing is already active',
          code: 'SHARING_ALREADY_ACTIVE',
        });
      const sessionId = randomUUID();
      const data = {
        sharing: true,
        sharingSessionId: sessionId,
        sharingStartedAt: Temporal.Instant.fromEpochMilliseconds(Date.now()),
        sequence: 0,
        revision: (old?.revision ?? 0) + 1,
      };
      if (old)
        await tx.orm.public.DriverTrackingState.where({
          workerId,
          companyId,
        }).update(data);
      else
        await tx.orm.public.DriverTrackingState.create({
          workerId,
          companyId,
          ...data,
        });
      const row = await tx.orm.public.DriverTrackingState.where({
        workerId,
        companyId,
      }).first();
      return {
        companyId,
        driverId: workerId,
        sessionId,
        serverTime: new Date().toISOString(),
        tracking: publicTracking(row),
      };
    });
    const { sessionId, ...data } = result;
    this.events.publish({ name: 'fleet:driver-status-changed', data });
    return { sessionId, tracking: result.tracking };
  }
  async stopSharing(proof: unknown, sessionId: string) {
    if (typeof sessionId !== 'string' || !uuid.test(sessionId))
      throw new BadRequestException('Invalid sharing session');
    const result = await this.write(proof, 'driver.location', true, async (tx, workerId, companyId) => {
      const row = await tx.orm.public.DriverTrackingState.where({
        workerId,
        companyId,
      }).first();
      if (!row || row.sharingSessionId !== sessionId) throw sharingNotActive();
      if (row.sharing) {
        if (row.revision >= 2147483646)
          throw new ConflictException('Tracking revision exhausted');
        await tx.orm.public.DriverTrackingState.where({
          workerId,
          companyId,
          sharingSessionId: sessionId,
        }).update({ sharing: false, revision: row.revision + 1 });
      }
      return {
        companyId,
        driverId: workerId,
        serverTime: new Date().toISOString(),
        tracking: publicTracking(
          await tx.orm.public.DriverTrackingState.where({
            workerId,
            companyId,
          }).first(),
        ),
      };
    });
    this.events.publish({ name: 'fleet:driver-status-changed', data: result });
    return result.tracking;
  }
  async accept(proof: unknown, input: unknown) {
    // Reject identity-bearing fields even if a future adapter accidentally forwards them.
    validateTelemetry(input, Date.now());
    const result = await this.write(proof, 'driver.location', false, async (tx, workerId, companyId) => {
      const now = Date.now();
      const sample = validateTelemetry(input, now);
      const row = await tx.orm.public.DriverTrackingState.where({
        workerId,
        companyId,
      }).first();
      if (!row?.sharing || row.sharingSessionId !== sample.sessionId)
        throw sharingNotActive();
      if (row.revision >= 2147483646)
        throw new ConflictException('Tracking revision exhausted');
      if (sample.capturedAt < instantToMs(row.sharingStartedAt))
        throw new BadRequestException('Sample predates sharing consent');
      assertTelemetryOrder(
        sample,
        {
          sequence: row.sequence,
          latitude: row.latitude,
          longitude: row.longitude,
          capturedAt: instantToMs(row.capturedAt),
          receivedAt: instantToMs(row.receivedAt),
          accuracy: row.accuracy,
        },
        now,
      );
      await tx.orm.public.DriverTrackingState.where({
        workerId,
        companyId,
        sharingSessionId: sample.sessionId,
      }).update({
        sequence: sample.sequence,
        latitude: sample.latitude,
        longitude: sample.longitude,
        capturedAt: Temporal.Instant.fromEpochMilliseconds(sample.capturedAt),
        receivedAt: Temporal.Instant.fromEpochMilliseconds(now),
        accuracy: sample.accuracy,
        speed: sample.speed,
        heading: sample.heading,
        revision: row.revision + 1,
      });
      return {
        companyId,
        driverId: workerId,
        serverTime: new Date(now).toISOString(),
        tracking: publicTracking(
          await tx.orm.public.DriverTrackingState.where({
            workerId,
            companyId,
          }).first(),
        ),
      };
    });
    this.events.publish({ name: 'fleet:location-updated', data: result });
    return result.tracking;
  }
}

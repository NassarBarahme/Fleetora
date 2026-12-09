import { publicTracking, type FleetTransaction } from './fleet.repository.js';
import type { FleetTrackingEvent } from './fleet.types.js';

/**
 * OD-139: suspension, offboarding and access revocation end the driver's sharing
 * session and clear the latest point, in the caller's transaction (which already
 * holds the company and worker locks). The session id is kept so an old session
 * can never resume or stop a newer one; new consent starts a new session.
 * Returns the event to publish after commit, or null when nothing was visible.
 */
export async function endDriverSharing(
  tx: FleetTransaction,
  companyId: string,
  workerId: string,
): Promise<FleetTrackingEvent | null> {
  const row = await tx.orm.public.DriverTrackingState.where({
    workerId,
    companyId,
  }).first();
  if (!row || (!row.sharing && row.latitude === null)) return null;
  await tx.orm.public.DriverTrackingState.where({ workerId, companyId }).update({
    sharing: false,
    latitude: null,
    longitude: null,
    capturedAt: null,
    receivedAt: null,
    accuracy: null,
    speed: null,
    heading: null,
    revision: row.revision + 1,
  });
  return {
    companyId,
    driverId: workerId,
    serverTime: new Date().toISOString(),
    tracking: publicTracking(
      await tx.orm.public.DriverTrackingState.where({ workerId, companyId }).first(),
    ),
  };
}

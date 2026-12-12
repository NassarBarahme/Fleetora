import type { PrismaService } from '../prisma/prisma.service.js';
import { inboxEventsFor, type ParcelChange } from './inbox-rules.js';

type Db = PrismaService['db'];
export type InboxTransaction = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * OD-247: writes the inbox entries of one parcel change inside the caller's
 * transaction, so a rollback leaves none. Parameters only: the parcel id and
 * its tracking number, never a recipient's name, phone or address.
 */
export async function recordParcelInbox(
  tx: InboxTransaction,
  parcel: { id: string; companyId: string; trackingNumber: string | null },
  change: ParcelChange,
) {
  for (const event of inboxEventsFor(change))
    await tx.orm.public.DriverNotification.create({
      companyId: parcel.companyId,
      workerId: event.workerId,
      type: event.type,
      parcelId: parcel.id,
      trackingNumber: parcel.trackingNumber,
    });
}

/** OD-247: the reporting driver hears that his incident report changed status. */
export async function recordIncidentInbox(
  tx: InboxTransaction,
  report: { id: string; companyId: string; workerId: string; reference: number; status: string },
) {
  await tx.orm.public.DriverNotification.create({
    companyId: report.companyId,
    workerId: report.workerId,
    type: 'INCIDENT_STATUS_CHANGED',
    incidentId: report.id,
    incidentReference: report.reference,
    incidentStatus: report.status,
  });
}

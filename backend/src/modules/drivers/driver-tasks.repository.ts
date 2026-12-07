import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  DRIVER_PARCEL_FIELDS,
  DRIVER_TASK_FIELDS,
} from './driver-task.mapper.js';
import type { DriverTaskStatus } from './driver-tasks.dto.js';

/**
 * Driver API v1 reads. Every query is scoped by the company and the Worker
 * resolved from the persisted driver account, never by client input.
 */
@Injectable()
export class DriverTasksRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private get orm() {
    return this.prisma.db.orm.public;
  }

  /** The persisted driver account of this user in this company, with its Worker. */
  account(userId: string, companyId: string) {
    return this.orm.DriverAccount.where({ userId, companyId })
      .select('workerId')
      .include('worker', (worker) =>
        worker.where({ companyId }).select('id', 'offboardedAt'),
      )
      .first();
  }

  /** One page of the driver's tasks plus the total: two queries, whatever the page size. */
  async tasks(
    companyId: string,
    workerId: string,
    statuses: readonly DriverTaskStatus[],
    page: number,
    pageSize: number,
  ) {
    const scope = () =>
      this.orm.Shipment.where({ companyId, workerId }).where((shipment) =>
        shipment.status.in([...statuses]),
      );
    const [rows, counted] = await Promise.all([
      scope()
        .select(...DRIVER_TASK_FIELDS)
        .orderBy([
          (shipment) => shipment.createdAt.asc(),
          (shipment) => shipment.id.asc(),
        ])
        .offset((page - 1) * pageSize)
        .limit(pageSize)
        .all(),
      scope().aggregate((aggregate) => ({ total: aggregate.count() })),
    ]);
    return { rows, total: Number(counted.total) };
  }

  /** A parcel assigned to this driver in this company, or null. */
  parcel(companyId: string, workerId: string, id: string) {
    return this.orm.Shipment.where({ id, companyId, workerId })
      .select(...DRIVER_PARCEL_FIELDS)
      .first();
  }

  attempts(companyId: string, shipmentId: string) {
    return this.orm.ParcelAttempt.where({ companyId, shipmentId })
      .select('outcome', 'reason', 'note', 'createdAt')
      .orderBy([
        (attempt) => attempt.createdAt.asc(),
        (attempt) => attempt.id.asc(),
      ])
      .all();
  }

  async merchantName(companyId: string, merchantId: string | null) {
    if (!merchantId) return null;
    const merchant = await this.orm.Merchant.where({ companyId, id: merchantId })
      .select('name')
      .first();
    return merchant?.name ?? null;
  }
}

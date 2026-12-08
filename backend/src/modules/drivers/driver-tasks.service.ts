import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { toDriverParcel, toDriverTask } from './driver-task.mapper.js';
import {
  DRIVER_TASK_STATUSES,
  type DriverTasksQueryDto,
} from './driver-tasks.dto.js';
import { DriverTasksRepository } from './driver-tasks.repository.js';

/** Driver API v1 PR-2 reads (DRIVER_API_V1 §3.2, OD-115, OD-118). */
@Injectable()
export class DriverTasksService {
  constructor(
    @Inject(DriverTasksRepository)
    private readonly repository: DriverTasksRepository,
  ) {}

  /**
   * Company and Worker from the persisted driver account. A non-driver token is
   * 403 DRIVER_REQUIRED; a missing account is an ended session (401); an
   * offboarded driver is fully denied (OD-118). Suspension still allows reads.
   * Revoked access never gets here: the access-token strategy rejects it (401).
   */
  private async driver(actor: TokenPayload) {
    if (actor.role !== 'DRIVER')
      throw new ForbiddenException({
        message: 'Driver account required',
        code: 'DRIVER_REQUIRED',
      });
    if (!actor.orgId) throw new UnauthorizedException();
    const account = await this.repository.account(actor.sub, actor.orgId);
    if (!account?.worker) throw new UnauthorizedException();
    if (account.worker.offboardedAt)
      throw new ForbiddenException({
        message: 'Driver offboarded',
        code: 'DRIVER_OFFBOARDED',
      });
    return { companyId: actor.orgId, workerId: account.worker.id };
  }

  async tasks(actor: TokenPayload, query: DriverTasksQueryDto) {
    const { companyId, workerId } = await this.driver(actor);
    const { rows, total } = await this.repository.tasks(
      companyId,
      workerId,
      query.status ? [query.status] : DRIVER_TASK_STATUSES,
      query.page,
      query.pageSize,
    );
    return {
      items: rows.map(toDriverTask),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async parcel(actor: TokenPayload, id: string) {
    const { companyId, workerId } = await this.driver(actor);
    const row = await this.repository.parcel(companyId, workerId, id);
    if (!row)
      throw new NotFoundException({
        message: 'Parcel not found',
        code: 'PARCEL_NOT_FOUND',
      });
    const [merchantName, attempts] = await Promise.all([
      this.repository.merchantName(companyId, row.merchantId),
      this.repository.attempts(companyId, row.id),
    ]);
    return toDriverParcel(row, merchantName, attempts);
  }
}

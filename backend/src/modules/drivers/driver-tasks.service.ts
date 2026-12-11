import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { Temporal } from 'temporal-polyfill';
import { businessDate } from '../../common/business-time.js';
import {
  toDriverDaySummary,
  toDriverHistoryItem,
  toDriverParcel,
  toDriverTask,
} from './driver-task.mapper.js';
import {
  DRIVER_TASK_STATUSES,
  type DriverDaySummaryQueryDto,
  type DriverHistoryQueryDto,
  type DriverTasksQueryDto,
} from './driver-tasks.dto.js';
import { driverSearch } from './driver-search.js';
import { businessDay, historyRange } from './driver-history-range.js';
import { DriverTasksRepository } from './driver-tasks.repository.js';
import { ProofsService } from '../proofs/proofs.service.js';

/** Driver API v1 PR-2 reads (DRIVER_API_V1 §3.2, OD-115, OD-118). */
@Injectable()
export class DriverTasksService {
  constructor(
    @Inject(DriverTasksRepository)
    private readonly repository: DriverTasksRepository,
    @Inject(ProofsService) private readonly proofs: ProofsService,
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
    return {
      companyId: actor.orgId,
      userId: actor.sub,
      workerId: account.worker.id,
    };
  }

  /** The same resolution for other driver reads (custody pending list, OD-230). */
  driverOf(actor: TokenPayload) {
    return this.driver(actor);
  }

  async tasks(actor: TokenPayload, query: DriverTasksQueryDto) {
    const { companyId, workerId } = await this.driver(actor);
    const { rows, total } = await this.repository.tasks(
      companyId,
      workerId,
      query.status ? [query.status] : DRIVER_TASK_STATUSES,
      query.page,
      query.pageSize,
      driverSearch(query.q),
    );
    // OD-235: additive and only when a proof is needed, so policy NONE and the
    // flag off keep the v1 task shape exactly.
    const policies = this.proofs.enabled
      ? await this.proofs.policiesFor(companyId, await this.repository.merchantsOf(companyId, rows.map((row) => row.id)))
      : new Map<string, string>();
    return {
      items: rows.map((row) => withProofRequirement(toDriverTask(row), policies.get(row.id))),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * v1.1 history: this driver's recorded outcomes in a business-date window
   * (default 30 days, at most 90). Suspended drivers may read (OD-118).
   */
  async history(actor: TokenPayload, query: DriverHistoryQueryDto) {
    const driver = await this.driver(actor);
    const window = historyRange(query);
    const { totals, items } = await this.repository.history({
      ...driver,
      window,
      status: query.status,
      search: driverSearch(query.q),
      page: query.page,
      pageSize: query.pageSize,
    });
    const total =
      query.status === 'DELIVERED'
        ? totals.delivered
        : query.status === 'FAILED_DELIVERY'
          ? totals.failed
          : totals.all;
    return {
      items: items.map(toDriverHistoryItem),
      total,
      totals,
      page: query.page,
      pageSize: query.pageSize,
      from: window.from,
      to: window.to,
    };
  }

  /** v1.1 day summary for one business date (default today, Asia/Hebron, OD-29). */
  async daySummary(actor: TokenPayload, query: DriverDaySummaryQueryDto) {
    const driver = await this.driver(actor);
    const date = query.date ?? businessDate(Temporal.Now.instant());
    const window = businessDay(date);
    const row = await this.repository.daySummary({ ...driver, window });
    return toDriverDaySummary(date, row);
  }

  async parcel(actor: TokenPayload, id: string) {
    const { companyId, workerId } = await this.driver(actor);
    const row = await this.repository.parcel(companyId, workerId, id);
    if (!row)
      throw new NotFoundException({
        message: 'Parcel not found',
        code: 'PARCEL_NOT_FOUND',
      });
    const [merchantName, attempts, policy, proof] = await Promise.all([
      this.repository.merchantName(companyId, row.merchantId),
      this.repository.attempts(companyId, row.id),
      this.proofs.enabled
        ? this.proofs.policyFor(this.repository.orm, companyId, row.merchantId)
        : undefined,
      // Read only with the feature on: the v1 read keeps its query count.
      this.proofs.enabled ? this.proofs.driverView(companyId, row.id) : null,
    ]);
    // OD-235: both additive, only when they apply.
    return {
      ...withProofRequirement(toDriverParcel(row, merchantName, attempts), policy),
      ...(proof ? { deliveryProof: proof } : {}),
    };
  }
}

/** OD-235: `proofRequirement` only when the parcel needs a proof. */
function withProofRequirement<T extends object>(item: T, policy: string | undefined) {
  return policy && policy !== 'NONE' ? { ...item, proofRequirement: policy } : item;
}

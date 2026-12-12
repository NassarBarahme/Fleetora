import { VehiclesRepository } from '../vehicles/vehicles.repository.js';
import type { AssignmentDto } from '../vehicles/vehicles.dto.js';
import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { ConflictException } from '@nestjs/common';
import { identityView, type IdentityOutcome, type IdentityRow } from './driver-identity-data.js';
import { DriverStaffIdentityService } from './driver-staff-identity.service.js';
import { DriversRepository } from './drivers.repository.js';
import { FleetEvents } from '../fleet/fleet-events.js';
import type { DriverCountsDto, ListDriversDto } from './dto/list-drivers.dto.js';
import type { DriverInputDto } from './dto/driver-input.dto.js';
import type {
  Driver,
  DriverRow,
  DriverCounts,
  DriverDetails,
  DriverListItem,
  DriverListRow,
  DriverPage,
  DriverPresence,
} from './drivers.types.js';

const PRESENCE: Record<DriverRow['status'], DriverPresence> = {
  ACTIVE: 'ONLINE',
  ON_BREAK: 'ON_BREAK',
  OFFLINE: 'OFFLINE',
  SUSPENDED: null,
};

/** A concurrent duplicate that passed the check is caught by the unique index. */
async function duplicateId<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error: unknown) {
    const state = typeof error === 'object' && error !== null ? String((error as { sqlState?: unknown; code?: unknown }).sqlState ?? (error as { code?: unknown }).code ?? '') : '';
    if (state === '23505')
      throw new ConflictException({ message: 'A driver with this ID number already exists', code: 'DRIVER_ID_ALREADY_EXISTS' });
    throw error;
  }
}

@Injectable()
export class DriversService {
  constructor(
    @Inject(DriversRepository) private readonly repository: DriversRepository,
    @Inject(VehiclesRepository) private readonly vehicles: VehiclesRepository,
    @Inject(FleetEvents) private readonly events: FleetEvents,
    // Optional for hand-built services in older tests; without it nothing runs after an identity write.
    @Optional() @Inject(DriverStaffIdentityService) private readonly identity?: DriverStaffIdentityService,
  ) {}

  private companyId(actor: TokenPayload | undefined): string {
    if (!actor?.sub) throw new UnauthorizedException();
    if (
      !['COMPANY_ADMIN', 'OPERATIONS'].includes(actor.role) ||
      typeof actor.orgId !== 'string' ||
      !actor.orgId.trim()
    ) {
      throw new ForbiddenException('Company administrator access required');
    }
    return actor.orgId;
  }

  // OD-44/OD-38: the live operational state (status, presence) leaves the
  // server only for Company Admin; other roles get the account state.
  private publicDriver(
    row: DriverRow,
    companyId: string,
    role: TokenPayload['role'],
  ): Driver {
    const vehicle = row.vehicle?.companyId === companyId ? row.vehicle : null;
    return {
      id: row.id,
      name: row.fullName,
      phone: row.phone,
      // OD-239..OD-241: masked ID, license summary and status; never the full ID.
      // Present whenever the repository read the identity columns (every real read does).
      ...('licenseGroups' in row ? identityView(row as IdentityRow) : {}),
      accountState: row.status === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE',
      ...(role === 'COMPANY_ADMIN' ? { status: row.status } : {}),
      vehicle: vehicle
        ? {
            id: vehicle.id,
            type: vehicle.type,
            plateNumber: vehicle.plateNumber,
            manufacturer: vehicle.manufacturer ?? null,
            model: vehicle.model ?? null,
          }
        : null,
    };
  }

  // OD-44/OD-38: the live presence badge is a Company Admin read; other roles
  // receive the account-state fields only.
  private listDriver(
    row: DriverListRow,
    companyId: string,
    role: TokenPayload['role'],
  ): DriverListItem {
    return {
      ...this.publicDriver(row, companyId, role),
      appActivated: row.appActivated,
      workload: { assigned: row.assigned, outForDelivery: row.outForDelivery },
      ...(role === 'COMPANY_ADMIN' ? { presence: PRESENCE[row.status] } : {}),
    };
  }

  async list(actor: TokenPayload, query: ListDriversDto): Promise<DriverPage> {
    const companyId = this.companyId(actor);
    const rows = await this.repository.findPage(companyId, query);
    return {
      companyId,
      items: rows
        .slice(0, query.pageSize)
        .map((row) => this.listDriver(row, companyId, actor.role)),
      page: query.page,
      pageSize: query.pageSize,
      hasNext: rows.length > query.pageSize,
    };
  }

  async counts(actor: TokenPayload, query: DriverCountsDto): Promise<DriverCounts> {
    const companyId = this.companyId(actor);
    return { companyId, ...(await this.repository.counts(companyId, { search: query.search, licenseStatus: query.licenseStatus })) };
  }

  async checkPhone(actor: TokenPayload, phone: string, excludeId?: string) {
    const companyId = this.companyId(actor);
    if (excludeId && !(await this.repository.findOne(companyId, excludeId)))
      throw new NotFoundException('Driver not found');
    return {
      companyId,
      duplicate: await this.repository.hasDuplicatePhone(
        companyId,
        phone,
        excludeId,
      ),
    };
  }

  async assign(
    actor: TokenPayload,
    id: string,
    input: AssignmentDto,
  ): Promise<DriverDetails> {
    this.companyId(actor);
    await this.vehicles.assign(actor, id, input);
    return this.details(actor, id);
  }

  async details(actor: TokenPayload, id: string): Promise<DriverDetails> {
    const companyId = this.companyId(actor);
    const row = await this.repository.findOne(companyId, id);
    if (!row) throw new NotFoundException('Driver not found');
    return { companyId, driver: this.publicDriver(row, companyId, actor.role) };
  }

  async create(
    actor: TokenPayload,
    input: DriverInputDto,
  ): Promise<DriverDetails> {
    this.companyId(actor);
    // Without `identity`: the original create, unchanged for old callers.
    if (!input.identity) return this.details(actor, await this.repository.create(actor, input));
    const { id, outcome } = await duplicateId(() => this.repository.createDriver(actor, input));
    return this.afterIdentity(actor, id, outcome);
  }

  /** After commit: delete replaced files, send the email confirmation, return warnings. */
  private async afterIdentity(actor: TokenPayload, id: string, outcome: IdentityOutcome): Promise<DriverDetails> {
    await this.identity?.afterWrite(actor, outcome);
    const details = await this.details(actor, id);
    return outcome.warnings.length ? { ...details, warnings: outcome.warnings } : details;
  }

  async update(
    actor: TokenPayload,
    id: string,
    input: DriverInputDto,
  ): Promise<DriverDetails> {
    this.companyId(actor);
    if (!input.identity) {
      await this.repository.update(actor, id, input);
      return this.details(actor, id);
    }
    const outcome = await duplicateId(() => this.repository.updateDriver(actor, id, input));
    return this.afterIdentity(actor, id, outcome);
  }

  async setSuspended(
    actor: TokenPayload,
    id: string,
    suspended: boolean,
    reason?: string,
  ): Promise<DriverDetails> {
    this.companyId(actor);
    // OD-139: suspension ends sharing; announce it after commit.
    const ended = await this.repository.setSuspended(actor, id, suspended, reason);
    if (ended) this.events.publish({ name: 'fleet:driver-status-changed', data: ended });
    return this.details(actor, id);
  }
}

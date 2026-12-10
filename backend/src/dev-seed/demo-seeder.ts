import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
  type INestApplicationContext,
} from '@nestjs/common';
import { plainToInstance, type ClassConstructor } from 'class-transformer';
import { validateSync } from 'class-validator';
import type pg from 'pg';
import { Temporal } from 'temporal-polyfill';
import type { TokenPayload, UserRole } from '../modules/auth/token/token.payload.js';
import { PrismaService } from '../modules/prisma/prisma.service.js';
import { PlatformService } from '../modules/platform/platform.service.js';
import { CompaniesService } from '../modules/companies/companies.service.js';
import {
  AcceptCompanyAdminDto,
  CreateCompanyDto,
} from '../modules/companies/companies.dto.js';
import { StaffService } from '../modules/staff/staff.service.js';
import {
  AcceptStaffInvitationDto,
  StaffInvitationDto,
} from '../modules/staff/staff.dto.js';
import { FleetRepository } from '../modules/fleet/fleet.repository.js';
import { HeadquartersInput } from '../modules/fleet/fleet.dto.js';
import { WarehousesService } from '../modules/warehouses/warehouses.service.js';
import { WarehouseInputDto } from '../modules/warehouses/dto/warehouse-input.dto.js';
import { DriversService } from '../modules/drivers/drivers.service.js';
import { DriverIdentityService } from '../modules/drivers/driver-identity.service.js';
import { AcceptDriverInvitationDto } from '../modules/drivers/driver-identity.dto.js';
import { DriverInputDto } from '../modules/drivers/dto/driver-input.dto.js';
import { normalizeDriverPhone } from '../modules/drivers/driver-phone.js';
import { VehiclesService } from '../modules/vehicles/vehicles.service.js';
import {
  AssignmentDto as VehicleAssignmentDto,
  VehicleInputDto,
} from '../modules/vehicles/vehicles.dto.js';
import { localityByName } from '../modules/localities/locality-search.js';
import { MerchantPricingService } from '../modules/merchant-pricing/merchant-pricing.service.js';
import {
  AssignMerchantPlanDto,
  PlanInputDto,
  ZoneInputDto,
} from '../modules/merchant-pricing/merchant-pricing.dto.js';
import { MerchantAccessService } from '../modules/merchant-access/merchant-access.service.js';
import {
  AcceptMerchantInvitationDto,
  CompanyMerchantInvitationDto,
  PreviewMerchantInvitationDto,
} from '../modules/merchant-access/merchant-access.dto.js';
import { MerchantParcelsService } from '../modules/merchant-portal/merchant-parcels.service.js';
import { MerchantPickupsService } from '../modules/merchant-portal/merchant-pickups.service.js';
import {
  MerchantCancelDto,
  MerchantParcelDto,
  MerchantPickupActionDto,
  MerchantPreviewDto,
  PickupCreateDto,
  PickupReceiptDto,
  PickupReviewDto,
} from '../modules/merchant-portal/merchant-portal.dto.js';
import { ParcelOperationsRepository } from '../modules/parcels/parcel-operations.repository.js';
import { ParcelFinanceRepository } from '../modules/parcels/parcel-finance.repository.js';
import {
  AttemptDto,
  AssignmentDto as ParcelAssignmentDto,
  CollectionDto,
  MerchantInputDto,
  MerchantEditDto,
  MethodDto,
  ReturnInputDto,
  TransitionDto,
} from '../modules/parcels/parcel.dto.js';
import { CURRENCIES, collectionTotal } from '../modules/parcels/parcel-domain.js';
import type { DevSeedOptions } from './dev-seed-guard.js';
import {
  DEMO_COMPANY,
  DEMO_DRIVERS,
  DEMO_MERCHANTS,
  DEMO_STAFF,
  DEMO_VEHICLES,
  DEMO_ZONES,
  demoBatches,
  merchantOwnerEmail,
  parcelPath,
  type DemoBatch,
  type DemoParcel,
  type DemoStatus,
} from './demo-plan.js';
import { backdateDemoBatches } from './demo-backdate.js';

export type DemoSeedSummary = {
  companyId: string;
  staff: number;
  drivers: number;
  vehicles: number;
  merchants: number;
  parcels: number;
  pickups: number;
  collections: number;
};

export type DemoSeederOptions = {
  /** Verifies the live connection before the dev-only timestamp update. */
  verifyDatabase: (client: pg.Client) => Promise<void>;
  log: (line: string) => void;
};

/** Validates like the global ValidationPipe (whitelist + transform). */
function dto<T extends object>(type: ClassConstructor<T>, plain: object): T {
  const value = plainToInstance(type, plain);
  const errors = validateSync(value, { whitelist: true });
  if (errors.length > 0)
    throw new BadRequestException(
      `Invalid demo input for ${type.name}: ${errors.map((e) => e.property).join(', ')}`,
    );
  return value;
}

const COMPANY_ROLES: readonly UserRole[] = ['COMPANY_ADMIN', 'ACCOUNTANT', 'OPERATIONS', 'WAREHOUSE', 'MERCHANT'];
function staffOrMerchantRole(role: string): UserRole {
  const match = COMPANY_ROLES.find((value) => value === role);
  if (!match) throw new Error('Demo user has an unexpected role');
  return match;
}
const demoStaffEmail = (role: (typeof DEMO_STAFF)[number]['role']) => {
  const member = DEMO_STAFF.find((m) => m.role === role);
  if (!member) throw new Error('Demo staff member is missing');
  return member.email;
};
const open = <T extends { acceptedAt: unknown; revokedAt: unknown }>(rows: readonly T[]) =>
  rows.filter((row) => !row.acceptedAt && !row.revokedAt);

const tokenFrom = (activationUrl: string) => {
  const token = new URLSearchParams(new URL(activationUrl).hash.slice(1)).get('token');
  if (!token) throw new Error('Activation link has no token');
  return token;
};

const isoIn = (hours: number) =>
  Temporal.Now.instant().add({ minutes: Math.round(hours * 60) }).toString();

/**
 * OD-159: how the seed delivers a parcel. With STAFF_COD_DELIVERY_ENFORCED and an
 * amount to collect, the company admin delivers with the exact CASH collection;
 * otherwise operations delivers and the accountant collects later (OD-148).
 */
export function demoDelivery(
  row: {
    codMinor: bigint;
    deliveryFeeMinor: bigint;
    serviceFeeMinor: bigint;
    feePayer: string;
    pricingMode: string;
    currency: string;
  },
  requiresCollection: boolean,
) {
  if (!requiresCollection)
    return { by: 'operations' as const, input: { outcome: 'DELIVERED' as const } };
  const total = collectionTotal(row.codMinor, row.deliveryFeeMinor, row.serviceFeeMinor, row.feePayer, row.pricingMode);
  return {
    by: 'admin' as const,
    input: {
      outcome: 'DELIVERED' as const,
      amount: formatMinor(total, row.currency),
      currency: row.currency,
      method: 'CASH',
      idempotencyKey: randomUUID(),
    },
  };
}
function formatMinor(minor: bigint, currency: string) {
  const digits = Object.entries(CURRENCIES).find(([key]) => key === currency)?.[1] ?? 2;
  const scale = 10n ** BigInt(digits);
  return `${minor / scale}.${(minor % scale).toString().padStart(digits, '0')}`;
}

export class DemoSeeder {
  private readonly prisma: PrismaService;
  constructor(
    private readonly app: INestApplicationContext,
    private readonly options: DemoSeederOptions,
  ) {
    this.prisma = app.get(PrismaService);
  }
  private get orm() {
    return this.prisma.db.orm.public;
  }

  async run(input: DevSeedOptions): Promise<DemoSeedSummary> {
    const platform = await this.platformActor(input.platformEmail);
    const companyId = await this.company(platform, input.password);
    const admin = await this.actorByEmail(companyId, DEMO_COMPANY.admin.email);
    await this.staff(companyId, admin, input.password);
    const operations = await this.actorByEmail(companyId, demoStaffEmail('OPERATIONS'));
    const accountant = await this.actorByEmail(companyId, demoStaffEmail('ACCOUNTANT'));
    await this.headquarters(companyId, admin);
    const warehouseId = await this.warehouse(companyId, admin);
    const drivers = await this.drivers(companyId, admin, input.password);
    await this.vehicles(companyId, admin, operations, drivers);
    const zones = await this.zones(companyId, admin);
    const merchants = await this.merchants(companyId, admin, input.password);
    this.options.log('Company, staff, fleet, pricing and merchants are ready.');
    const batches = demoBatches();
    const context = { companyId, admin, operations, accountant, warehouseId, drivers, zones, merchants };
    for (const batch of batches) await this.batch(context, batch);
    const moved = await backdateDemoBatches(
      process.env.DATABASE_URL ?? '',
      companyId,
      await this.backdateInput(companyId, batches, merchants),
      this.options.verifyDatabase,
    );
    this.options.log(`Parcels are ready; ${moved} batch(es) moved into the last 14 days.`);
    return this.summary(companyId);
  }

  private async platformActor(email: string): Promise<TokenPayload> {
    const user = await this.orm.User.where({ email, role: 'PLATFORM_ADMIN' }).first();
    if (!user) throw new Error('--as must name an existing SUPER_ADMIN platform account');
    const actor: TokenPayload = {
      sub: user.id,
      email,
      role: 'PLATFORM_ADMIN',
      orgId: '',
      sessionVersion: user.authVersion,
    };
    try {
      await this.app.get(PlatformService).me(actor);
    } catch (error: unknown) {
      if (error instanceof ForbiddenException || error instanceof UnauthorizedException)
        throw new Error('--as must name an existing SUPER_ADMIN platform account');
      throw error;
    }
    return actor;
  }

  /** Mirrors the claims issued at sign-in (AuthService.buildAuthResponse). */
  private async actor(userId: string): Promise<TokenPayload> {
    const user = await this.orm.User.where({ id: userId }).first();
    const company = user?.companyId
      ? await this.orm.Company.where({ id: user.companyId }).first()
      : null;
    if (!user?.companyId || !company) throw new Error('Demo user has no company');
    return {
      sub: user.id,
      email: user.email ?? '',
      role: staffOrMerchantRole(user.role),
      orgId: user.companyId,
      companyVersion: company.accessVersion,
    };
  }
  private async actorByEmail(companyId: string, email: string) {
    const user = await this.orm.User.where({ companyId, email }).first();
    if (!user) throw new Error('Demo user is missing');
    return this.actor(user.id);
  }

  private async company(platform: TokenPayload, password: string) {
    const companies = this.app.get(CompaniesService);
    let company = await this.orm.Company.where({ name: DEMO_COMPANY.name }).first();
    if (!company) {
      const created = await companies.create(
        platform,
        dto(CreateCompanyDto, {
          name: DEMO_COMPANY.name,
          phone: DEMO_COMPANY.phone,
          address: DEMO_COMPANY.address,
          currency: DEMO_COMPANY.currency,
          adminName: DEMO_COMPANY.admin.name,
          adminEmail: DEMO_COMPANY.admin.email,
        }),
      );
      company = await this.orm.Company.where({ name: DEMO_COMPANY.name }).first();
      if (!company) throw new Error('DEMO-Company was not created');
      await this.acceptCompanyAdmin(created.activationUrl, password);
    }
    const admin = company.primaryAdminId
      ? await this.orm.User.where({ id: company.primaryAdminId }).first()
      : null;
    if (admin?.email !== DEMO_COMPANY.admin.email)
      throw new Error('A company named DEMO-Company exists that the dev seed did not create');
    if (company.approvalStatus !== 'ACTIVE' || company.suspended)
      throw new Error('DEMO-Company is not active');
    if (!admin.isActive) {
      const reissued = await companies.reissueWithActivationUrl(platform, company.id);
      await this.acceptCompanyAdmin(reissued.activationUrl, password);
    }
    return company.id;
  }
  private async acceptCompanyAdmin(activationUrl: string, password: string) {
    await this.app.get(CompaniesService).accept(
      dto(AcceptCompanyAdminDto, {
        token: tokenFrom(activationUrl),
        name: DEMO_COMPANY.admin.name,
        password,
      }),
    );
  }

  private async staff(companyId: string, admin: TokenPayload, password: string) {
    const service = this.app.get(StaffService);
    for (const member of DEMO_STAFF) {
      if (await this.orm.User.where({ companyId, email: member.email }).first()) continue;
      // A previous interrupted run may have left an unaccepted invitation.
      const pending = open(
        await this.orm.StaffInvitation.where({ companyId, email: member.email }).all(),
      );
      for (const invitation of pending) await service.revoke(admin, invitation.id);
      const issued = await service.issue(
        admin,
        dto(StaffInvitationDto, { email: member.email, role: member.role }),
      );
      await service.accept(
        dto(AcceptStaffInvitationDto, { token: issued.token, name: member.name, password }),
      );
    }
  }

  private async headquarters(companyId: string, admin: TokenPayload) {
    if (await this.orm.CompanyHeadquarters.where({ companyId }).first()) return;
    await this.app.get(FleetRepository).saveHeadquarters(
      admin,
      dto(HeadquartersInput, { ...DEMO_COMPANY.headquarters, expectedRevision: 0 }),
    );
  }

  private async warehouse(companyId: string, admin: TokenPayload) {
    const name = DEMO_COMPANY.warehouse.name;
    if (!(await this.orm.Warehouse.where({ companyId, name }).first()))
      await this.app.get(WarehousesService).create(
        admin,
        dto(WarehouseInputDto, DEMO_COMPANY.warehouse),
      );
    const row = await this.orm.Warehouse.where({ companyId, name }).first();
    if (!row) throw new Error('Demo warehouse is missing');
    return row.id;
  }

  private async drivers(companyId: string, admin: TokenPayload, password: string) {
    const ids: string[] = [];
    for (const driver of DEMO_DRIVERS) {
      const phone = normalizeDriverPhone(driver.phone);
      if (!(await this.orm.Worker.where({ companyId, phone }).first()))
        await this.app.get(DriversService).create(admin, dto(DriverInputDto, driver));
      const row = await this.orm.Worker.where({ companyId, phone }).first();
      if (!row) throw new Error('Demo driver is missing');
      ids.push(row.id);
    }
    const workerId = ids[0];
    if (!workerId) throw new Error('Demo driver is missing');
    const identity = this.app.get(DriverIdentityService);
    if (!(await identity.overview(admin, workerId)).linked) {
      const invitation = await identity.issue(admin, workerId);
      await identity.accept(dto(AcceptDriverInvitationDto, {
        token: tokenFrom(invitation.url), password,
      }));
    }
    return ids;
  }

  private async vehicles(
    companyId: string,
    admin: TokenPayload,
    operations: TokenPayload,
    drivers: readonly string[],
  ) {
    for (const vehicle of DEMO_VEHICLES) {
      const plateNumber = vehicle.plateNumber.toUpperCase();
      if (!(await this.orm.Vehicle.where({ companyId, plateNumber }).first()))
        await this.app.get(VehiclesService).save(admin, dto(VehicleInputDto, vehicle));
      const row = await this.orm.Vehicle.where({ companyId, plateNumber }).first();
      const driverId = drivers[vehicle.driver];
      if (!row || !driverId) throw new Error('Demo vehicle is missing');
      const driver = await this.orm.Worker.where({ companyId, id: driverId }).first();
      const holder = await this.orm.Worker.where({ companyId, vehicleId: row.id }).first();
      if (driver && !driver.vehicleId && !holder)
        await this.app.get(DriversService).assign(
          operations,
          driverId,
          dto(VehicleAssignmentDto, { vehicleId: row.id, expectedVehicleId: null }),
        );
    }
  }

  private async zones(companyId: string, admin: TokenPayload) {
    const pricing = this.app.get(MerchantPricingService);
    const ids = new Map<string, string>();
    for (const zone of DEMO_ZONES) {
      if (!(await this.orm.DeliveryZone.where({ companyId, city: zone.city }).first()))
        await pricing.saveZone(
          admin,
          dto(ZoneInputDto, { name: zone.name, city: zone.city, baseFee: zone.baseFee, currency: 'ILS' }),
        );
      const row = await this.orm.DeliveryZone.where({ companyId, city: zone.city }).first();
      if (!row) throw new Error('Demo zone is missing');
      ids.set(zone.city, row.id);
      // OD-105: each demo zone serves its listed city, so a parcel's town determines its zone.
      const locality = localityByName(await this.orm.Locality.where({ active: true }).all(), zone.city);
      if (!locality) throw new Error(`Demo zone town is not listed: ${zone.city}`);
      if (!(await this.orm.DeliveryZoneLocality.where({ companyId, localityId: locality.id }).first()))
        await pricing.linkLocality(admin, row.id, locality.id);
    }
    if (!(await this.orm.MerchantPlan.where({ companyId, name: DEMO_COMPANY.plan }).first()))
      await pricing.savePlan(admin, dto(PlanInputDto, { name: DEMO_COMPANY.plan, currency: 'ILS' }));
    return ids;
  }

  private async merchants(companyId: string, admin: TokenPayload, password: string) {
    const operations = this.app.get(ParcelOperationsRepository);
    const access = this.app.get(MerchantAccessService);
    const plan = await this.orm.MerchantPlan.where({ companyId, name: DEMO_COMPANY.plan }).first();
    if (!plan) throw new Error('Demo plan is missing');
    const result: { id: string; owner: TokenPayload | null }[] = [];
    for (const spec of DEMO_MERCHANTS) {
      const zone = DEMO_ZONES.find((z) => z.city === spec.city);
      if (!(await this.orm.Merchant.where({ companyId, name: spec.name }).first()))
        await operations.saveMerchant(
          admin,
          dto(MerchantInputDto, {
            name: spec.name,
            contactName: spec.contactName,
            phone: spec.phone,
            pickupAddress: spec.pickupAddress,
            city: spec.city,
            latitude: zone?.lat,
            longitude: zone?.lng,
            currency: 'ILS',
            deliveryFee: zone?.baseFee ?? '15.00',
            returnFee: '10.00',
            returnFeePolicy: 'ON_MERCHANT_HANDOFF',
            serviceFee: '0.00',
            feePayer: 'MERCHANT',
          }),
        );
      let merchant = await this.orm.Merchant.where({ companyId, name: spec.name }).first();
      if (!merchant) throw new Error('Demo merchant is missing');
      // Existing demo rows used to be skipped entirely, leaving stale city /
      // address pairs after a rerun. Repair only the fixture's pickup address;
      // preserve its current commercial terms and use the normal audited write.
      if (merchant.city !== spec.city || merchant.pickupAddress !== spec.pickupAddress) {
        await operations.saveMerchant(admin, dto(MerchantEditDto, {
          name: merchant.name,
          contactName: merchant.contactName,
          phone: merchant.phone,
          secondaryPhone: merchant.secondaryPhone,
          latitude: merchant.latitude,
          longitude: merchant.longitude,
          notes: merchant.notes,
          active: merchant.active,
          currency: merchant.currency,
          returnFeePolicy: merchant.returnFeePolicy,
          feePayer: merchant.feePayer,
          paymentNotes: merchant.paymentNotes,
          revision: merchant.revision,
          city: spec.city,
          pickupAddress: spec.pickupAddress,
          pickupLocality: null,
          pickupArea: null,
          pickupLandmark: null,
          deliveryFee: formatMinor(merchant.deliveryFeeMinor, merchant.currency),
          returnFee: formatMinor(merchant.returnFeeMinor, merchant.currency),
          serviceFee: formatMinor(merchant.serviceFeeMinor, merchant.currency),
        }), merchant.id);
        merchant = await this.orm.Merchant.where({ companyId, id: merchant.id }).first();
        if (!merchant) throw new Error('Demo merchant is missing');
      }
      const email = merchantOwnerEmail(spec.key);
      if (spec.activation === 'ACTIVE' && !merchant.planId) {
        await this.app.get(MerchantPricingService).assignPlan(
          admin,
          merchant.id,
          dto(AssignMerchantPlanDto, { planId: plan.id, revision: merchant.revision, discountAmount: '0' }),
        );
        merchant = await this.orm.Merchant.where({ companyId, id: merchant.id }).first();
        if (!merchant) throw new Error('Demo merchant is missing');
      }
      const pending = open(
        await this.orm.MerchantInvitation.where({ companyId, merchantId: merchant.id }).all(),
      );
      const valid = pending.filter(
        (i) => Temporal.Instant.compare(i.expiresAt, Temporal.Now.instant()) > 0,
      );
      if (spec.activation === 'ACTIVE' && merchant.activationStatus === 'PENDING') {
        for (const invitation of valid) await access.revoke(admin, invitation.id, merchant.id);
        const issued = await access.issueByAdmin(
          admin,
          merchant.id,
          dto(CompanyMerchantInvitationDto, { email, role: 'OWNER', permissions: [] }),
        );
        const preview = await access.previewInvitation(
          dto(PreviewMerchantInvitationDto, { token: issued.token }),
        );
        await access.accept(
          dto(AcceptMerchantInvitationDto, {
            token: issued.token,
            name: spec.contactName,
            password,
            acceptAgreement: true,
            agreementRevision: preview.agreement?.merchantRevision,
          }),
        );
      }
      if (spec.activation === 'PENDING_INVITED' && valid.length === 0)
        await access.issueByAdmin(
          admin,
          merchant.id,
          dto(CompanyMerchantInvitationDto, { email, role: 'OWNER', permissions: [], expiresInHours: 168 }),
        );
      result.push({
        id: merchant.id,
        owner: spec.activation === 'ACTIVE' ? await this.actorByEmail(companyId, email) : null,
      });
    }
    return result;
  }

  private async batch(
    context: {
      companyId: string;
      admin: TokenPayload;
      operations: TokenPayload;
      accountant: TokenPayload;
      warehouseId: string;
      drivers: readonly string[];
      zones: ReadonlyMap<string, string>;
      merchants: readonly { id: string; owner: TokenPayload | null }[];
    },
    batch: DemoBatch,
  ) {
    const merchant = context.merchants[batch.merchant];
    const driverId = context.drivers[batch.driver];
    if (!merchant?.owner || !driverId) throw new Error('Demo batch has no active merchant');
    const owner = merchant.owner;
    const ids: string[] = [];
    for (const [index, parcel] of batch.parcels.entries())
      ids.push(await this.parcel(context.companyId, merchant.id, owner, context.zones, parcel, index));
    if (batch.pickup)
      await this.pickup(context, batch, owner, merchant.id, ids, driverId);
    for (const [index, parcel] of batch.parcels.entries()) {
      const id = ids[index];
      if (!id) continue;
      await this.advance(context, owner, id, parcel, parcelPath(batch, parcel), driverId, !!batch.pickup);
      await this.cash(context.companyId, context.accountant, id, parcel);
    }
  }

  private async parcel(
    companyId: string,
    merchantId: string,
    owner: TokenPayload,
    zones: ReadonlyMap<string, string>,
    parcel: DemoParcel,
    index: number,
  ) {
    const existing = await this.orm.Shipment.where({
      companyId,
      merchantId,
      merchantReference: parcel.reference,
    }).first();
    if (existing) return existing.id;
    const zoneId = zones.get(parcel.city);
    const zone = DEMO_ZONES.find((z) => z.city === parcel.city);
    if (!zoneId || !zone) throw new Error('Demo zone is missing');
    const service = this.app.get(MerchantParcelsService);
    const { preview } = await service.preview(
      owner,
      dto(MerchantPreviewDto, { zoneId, finalCustomerAmount: parcel.amount }),
    );
    const offset = ((index % 5) - 2) * 0.004;
    await service.create(
      owner,
      dto(MerchantParcelDto, {
        recipientName: parcel.recipientName,
        recipientPhone: parcel.recipientPhone,
        city: parcel.city,
        destination: parcel.destination,
        description: parcel.description,
        pieces: parcel.pieces,
        zoneId,
        finalCustomerAmount: parcel.amount,
        collectionMode: parcel.amount === '0.00' ? 'PREPAID' : 'COD',
        pricingVersion: preview.pricingVersion,
        merchantReference: parcel.reference,
        latitude: Number((zone.lat + offset).toFixed(5)),
        longitude: Number((zone.lng - offset).toFixed(5)),
        idempotencyKey: randomUUID(),
      }),
    );
    const row = await this.orm.Shipment.where({
      companyId,
      merchantId,
      merchantReference: parcel.reference,
    }).first();
    if (!row) throw new Error('Demo parcel was not created');
    return row.id;
  }

  private async pickup(
    context: { companyId: string; operations: TokenPayload; warehouseId: string },
    batch: DemoBatch,
    owner: TokenPayload,
    merchantId: string,
    parcelIds: readonly string[],
    driverId: string,
  ) {
    const plan = batch.pickup;
    const first = parcelIds[0];
    if (!plan || !first) return;
    const pickups = this.app.get(MerchantPickupsService);
    const dropoff = plan.method === 'WAREHOUSE_DROPOFF';
    let link = await this.orm.PickupParcel.where({ companyId: context.companyId, shipmentId: first }).first();
    if (!link) {
      await pickups.create(
        owner,
        dto(PickupCreateDto, {
          parcelIds,
          method: plan.method,
          ...(dropoff
            ? { warehouseId: context.warehouseId }
            : { preferredFrom: isoIn(1), preferredTo: isoIn(3) }),
          notes: `طلب استلام ${batch.key}`,
          idempotencyKey: randomUUID(),
        }),
      );
      link = await this.orm.PickupParcel.where({ companyId: context.companyId, shipmentId: first }).first();
    }
    if (!link) throw new Error('Demo pickup is missing');
    const id = link.pickupId;
    // Alternate between a direct confirmation and a proposal the merchant accepts.
    const viaProposal = !dropoff && (plan.stage === 'PROPOSED' || Number(batch.key.slice(1)) % 2 === 1);
    for (;;) {
      const pickup = await this.orm.PickupRequest.where({ companyId: context.companyId, id, merchantId }).first();
      if (!pickup || pickup.status === plan.stage || pickup.status === 'RECEIVED') return;
      if (pickup.status === 'REQUESTED')
        await pickups.review(
          context.operations,
          id,
          dto(PickupReviewDto, {
            revision: pickup.revision,
            action: viaProposal ? 'PROPOSE' : 'CONFIRM',
            from: isoIn(viaProposal ? 2 : 1),
            to: isoIn(viaProposal ? 4 : 3),
            ...(dropoff ? { warehouseId: context.warehouseId } : { workerId: driverId }),
          }),
        );
      else if (pickup.status === 'PROPOSED')
        await pickups.merchantAction(
          owner,
          id,
          dto(MerchantPickupActionDto, { revision: pickup.revision, action: 'ACCEPT_PROPOSAL' }),
        );
      else if (pickup.status === 'CONFIRMED') {
        const pending = await this.orm.PickupParcel.where({
          companyId: context.companyId,
          pickupId: id,
          receipt: 'PENDING',
        }).all();
        await pickups.receive(
          context.operations,
          id,
          dto(PickupReceiptDto, {
            revision: pickup.revision,
            parcels: pending.map((p) => ({ parcelId: p.shipmentId, receipt: 'RECEIVED' })),
          }),
        );
      } else throw new Error(`Demo pickup ${batch.key} is ${pickup.status}`);
    }
  }

  /** Resumes a parcel from its current status along its planned path. */
  private async advance(
    context: { companyId: string; admin: TokenPayload; operations: TokenPayload; warehouseId: string },
    owner: TokenPayload,
    id: string,
    parcel: DemoParcel,
    path: readonly DemoStatus[],
    driverId: string,
    viaPickup: boolean,
  ) {
    const positions: string[] = ['CREATED', ...path];
    const attemptsAt = positions.map(
      (_status, index) =>
        positions.slice(0, index + 1).filter((s) => s === 'DELIVERED' || s === 'FAILED_DELIVERY').length,
    );
    const ops = this.app.get(ParcelOperationsRepository);
    const actor = context.operations;
    for (;;) {
      const row = await this.orm.Shipment.where({ companyId: context.companyId, id }).first();
      if (!row) throw new Error('Demo parcel is missing');
      const at = positions.findIndex(
        (status, index) => status === row.status && attemptsAt[index] === row.attemptCount,
      );
      if (at < 0)
        throw new Error(`Demo parcel ${parcel.reference} is in an unexpected state; reset the local database`);
      const next = positions[at + 1];
      if (!next) return;
      const revision = row.revision;
      if (row.status === 'CREATED' && next !== 'CANCELLED') {
        // The pickup receipt moves parcels out of CREATED; an open pickup leaves them there.
        if (viaPickup) return;
        throw new Error(`Demo parcel ${parcel.reference} needs a pickup`);
      }
      switch (next) {
        case 'CANCELLED':
          await this.app.get(MerchantParcelsService).cancel(
            owner,
            id,
            dto(MerchantCancelDto, { revision, reason: 'ألغى العميل الطلب قبل الاستلام' }),
          );
          break;
        case 'AT_WAREHOUSE':
          await ops.transition(actor, id, dto(TransitionDto, { status: next, revision, warehouseId: context.warehouseId }));
          break;
        case 'ASSIGNED':
          await ops.assignment(actor, id, dto(ParcelAssignmentDto, { workerId: driverId, revision }));
          break;
        case 'OUT_FOR_DELIVERY':
          await ops.transition(actor, id, dto(TransitionDto, { status: next, revision }));
          break;
        case 'DELIVERED':
          // OD-159: with STAFF_COD_DELIVERY_ENFORCED, a parcel with an amount to
          // collect is delivered by the company admin together with the collection;
          // otherwise the old deliver-then-collect flow (OD-148, see cash()).
          {
            const delivery = demoDelivery(row, ops.deliveryRequiresCollection(row));
            await ops.attempt(
              delivery.by === 'admin' ? context.admin : actor,
              id,
              dto(AttemptDto, { ...delivery.input, revision }),
            );
          }
          break;
        case 'FAILED_DELIVERY':
          await ops.attempt(actor, id, dto(AttemptDto, { outcome: 'FAILED', reason: parcel.failureReason, revision }));
          break;
        case 'RETURN_IN_PROGRESS':
          await ops.startReturn(
            actor,
            dto(ReturnInputDto, { parcelId: id, revision, reason: parcel.returnReason, note: parcel.failureReason }),
          );
          break;
        case 'RETURNED_TO_WAREHOUSE':
        case 'RETURNED_TO_MERCHANT': {
          const record = await this.orm.ParcelReturn.where({ companyId: context.companyId, shipmentId: id }).first();
          if (!record) throw new Error('Demo return is missing');
          await ops.returnTransition(actor, record.id, dto(TransitionDto, { status: next, revision }));
          break;
        }
        default:
          throw new Error(`Demo parcel ${parcel.reference} cannot reach ${next}`);
      }
    }
  }

  private async cash(companyId: string, accountant: TokenPayload, id: string, parcel: DemoParcel) {
    if (!parcel.collect) return;
    const finance = this.app.get(ParcelFinanceRepository);
    const row = await this.orm.Shipment.where({ companyId, id }).first();
    if (!row || row.status !== 'DELIVERED') return;
    const amount = formatMinor(row.codMinor, row.currency);
    if (!(await this.orm.CodCollection.where({ companyId, shipmentId: id }).first()))
      await finance.collect(
        accountant,
        dto(CollectionDto, { parcelId: id, amount, method: 'CASH', idempotencyKey: randomUUID() }),
      );
    const collection = await this.orm.CodCollection.where({ companyId, shipmentId: id }).first();
    if (!parcel.remit || !collection) return;
    if (!(await this.orm.CashRemittance.where({ companyId, collectionId: collection.id }).first()))
      await finance.remit(
        accountant,
        collection.id,
        dto(MethodDto, { amount, method: 'CASH', idempotencyKey: randomUUID() }),
      );
  }

  private async backdateInput(
    companyId: string,
    batches: readonly DemoBatch[],
    merchants: readonly { id: string }[],
  ) {
    const input = [];
    for (const batch of batches) {
      const merchantId = merchants[batch.merchant]?.id;
      if (!merchantId) continue;
      const shipmentIds: string[] = [];
      for (const parcel of batch.parcels) {
        const row = await this.orm.Shipment.where({ companyId, merchantId, merchantReference: parcel.reference }).first();
        if (row) shipmentIds.push(row.id);
      }
      const pickupIds = new Set<string>();
      for (const shipmentId of shipmentIds)
        for (const link of await this.orm.PickupParcel.where({ companyId, shipmentId }).all())
          pickupIds.add(link.pickupId);
      input.push({ key: batch.key, daysAgo: batch.daysAgo, hoursEarlier: batch.hoursEarlier, shipmentIds, pickupIds: [...pickupIds] });
    }
    return input;
  }

  private async summary(companyId: string): Promise<DemoSeedSummary> {
    const users = await this.orm.User.where({ companyId }).all();
    return {
      companyId,
      staff: users.filter((u) => u.role !== 'MERCHANT' && u.role !== 'DRIVER').length,
      drivers: (await this.orm.Worker.where({ companyId }).all()).length,
      vehicles: (await this.orm.Vehicle.where({ companyId }).all()).length,
      merchants: (await this.orm.Merchant.where({ companyId }).all()).length,
      parcels: (await this.orm.Shipment.where({ companyId }).all()).length,
      pickups: (await this.orm.PickupRequest.where({ companyId }).all()).length,
      collections: (await this.orm.CodCollection.where({ companyId }).all()).length,
    };
  }
}

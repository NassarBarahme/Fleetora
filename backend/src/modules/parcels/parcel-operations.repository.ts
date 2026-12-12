import { assertLicenseNotExpired } from './driver-license-gate.js';
import { Temporal } from 'temporal-polyfill';
import { deriveMerchantJourney, ownerInvitationState } from './merchant-journey.js';
import { parcelAddress } from './parcel-address.js';
import { merchantPickupAddress } from '../merchants/merchant-address.js';
import { normalizeLookupSearch } from './lookup-search.js';
import {
  MERCHANT_LIST_GROUPS,
  type BusinessMerchantCountsDto,
  type BusinessMerchantListDto,
  type MerchantListGroup,
} from '../merchants/dto/business-merchant-list.dto.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { not, or } from '@prisma/orm-postgres/orm-client';
import { scopedShipmentsSql, shipmentFilter } from './parcel-filters.js';
import {
  businessDateRange,
  businessInstant,
} from '../../common/business-time.js';
import {
  ASSIGNABLE_STATUSES,
  LEGACY_STATUSES,
  REACHABLE_STATUSES,
  rowActions,
} from './parcel-stages.js';
import { generateTrackingNumber } from '../../common/tracking-number.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import {
  assertActiveMerchant,
  amount,
  assertRevision,
  assertTransition,
  capabilities,
  collectionTotal,
  company,
  money,
  TRANSITIONS,
} from './parcel-domain.js';
import { recordCodCollection } from './cod-collection.js';
import {
  assertCollectible,
  codRequired,
  deliveryPayloadHash,
  replays,
  type Idempotency,
} from './cod-delivery.js';
import {
  ParcelStore,
  historyView,
  instant,
  now,
  page,
  pattern,
  wire,
  type ParcelTransaction,
  type ParcelRow,
  RETURN_PARCEL_FIELDS,
} from './parcel-store.js';
import { ParcelLedger } from './parcel-ledger.js';
import { editNote, presentHistory } from './parcel-history.js';
import {
  custodyHeld,
  custodySwitchOn,
  placeCustodyHold,
  releaseCustodyHold,
} from './custody-hold.js';
import { custodyView } from './custody-view.js';
import { ProofsService } from '../proofs/proofs.service.js';
import { companyCurrency } from './company-currency.js';
import { MerchantPricingService } from '../merchant-pricing/merchant-pricing.service.js';
import { lockLinkableWarehouse } from '../warehouses/warehouses.repository.js';
import {
  MerchantWorkflowError,
  requireCollectionMode,
} from '../merchant-portal/merchant-portal.domain.js';
import type {
  AssignmentDto,
  AttemptDto,
  BulkAssignmentDto,
  LocationDto,
  CustodyOverrideDto,
  MerchantEditDto,
  MerchantInputDto,
  PageDto,
  ParcelEditDto,
  ParcelInputDto,
  ParcelListDto,
  ParcelQuoteDto,
  ReturnInputDto,
  StatusCountsQueryDto,
  TransitionDto,
} from './parcel.dto.js';
export type BulkAssignmentResult =
  | { id: string; ok: true; status: string; revision: number }
  | { id: string; ok: false; error: { statusCode: number; message: string } };
import { RECEIVING_STATUSES } from './parcel.dto.js';
type ReceivingWarehouse = { id: string; name: string };
// OD-14: Operations receives contact/address/activation data, never merchant terms.
function merchantView(actor: TokenPayload, merchant: Parameters<typeof wire>[0]) {
  const row = wire(merchant);
  if (actor.role !== 'OPERATIONS') return row;
  const fields = ['id', 'companyId', 'name', 'contactName', 'phone', 'secondaryPhone',
    'pickupAddress', 'city', 'pickupLocality', 'pickupArea', 'pickupLandmark',
    'latitude', 'longitude', 'active', 'activationStatus',
    'revision', 'createdAt', 'updatedAt'];
  return Object.fromEntries(fields.filter(key => key in row).map(key => [key, row[key]]));
}
/** UI-00 merchant search terms: folded text and a local-or-E.164 phone fragment. */
function merchantSearch(search: string | undefined) {
  const term = normalizeLookupSearch(search ?? '');
  const digits = (search ?? '').replace(/\D/g, '').replace(/^0+/, '');
  return { term, phone: digits.length >= 3 ? digits : '' };
}
function status(value: string): asserts value is ParcelRow['status'] {
  if (!Object.hasOwn(TRANSITIONS, value))
    throw new BadRequestException('Invalid parcel status');
}
function coordinates(
  latitude: number | undefined,
  longitude: number | undefined,
) {
  if ((latitude == null) !== (longitude == null))
    throw new BadRequestException('Both coordinates are required');
}
@Injectable()
export class ParcelOperationsRepository {
  constructor(
    @Inject(ParcelStore) private readonly store: ParcelStore,
    @Inject(ParcelLedger) private readonly ledger: ParcelLedger,
    @Inject(MerchantPricingService)
    private readonly pricing: MerchantPricingService,
    /** Optional so a repository built without configuration keeps the flag off. */
    @Optional()
    @Inject(ConfigService)
    private readonly config?: ConfigService,
    /** OD-235: optional so a repository built without it shows no proof. */
    @Optional()
    @Inject(ProofsService)
    private readonly proofs?: ProofsService,
  ) {}
  /** OD-235: the decrypted delivery photo, for COMPANY_ADMIN and OPERATIONS (audited). */
  async proofPhoto(actor: TokenPayload, id: string) {
    const companyId = company(actor, 'viewProofs');
    if (!this.proofs) throw new NotFoundException('Proof photo not found');
    const parcel = await this.store.orm.Shipment.where({ companyId, id }).select('id').first();
    if (!parcel) throw new NotFoundException('Parcel not found');
    return this.proofs.staffPhoto(actor, companyId, id);
  }
  /** OD-156: STAFF_COD_DELIVERY_ENFORCED, off unless exactly "true". */
  private codDeliveryEnforced() {
    return this.config?.get<string>('STAFF_COD_DELIVERY_ENFORCED') === 'true';
  }
  /**
   * OD-144 / OD-156: with the flag on, a staff DELIVERED on this parcel needs the
   * collection (an amount to collect > 0), which only COMPANY_ADMIN may record.
   */
  deliveryRequiresCollection(parcel: {
    codMinor: bigint;
    deliveryFeeMinor: bigint;
    serviceFeeMinor: bigint;
    feePayer: string;
    pricingMode: string;
  }) {
    return (
      this.codDeliveryEnforced() &&
      collectionTotal(
        parcel.codMinor,
        parcel.deliveryFeeMinor,
        parcel.serviceFeeMinor,
        parcel.feePayer,
        parcel.pricingMode,
      ) > 0n
    );
  }
  /**
   * UI-00 / OD-43 merchant list. The same SQL predicate (company, search, grouping)
   * feeds merchantCounts, so each tab count equals its filtered list. Search folds
   * Arabic like LookupRepository on name and contact; a phone typed in local form
   * (0599...) matches the stored E.164 number. strpos keeps % and _ literal.
   */
  async merchants(actor: TokenPayload, q: BusinessMerchantListDto) {
    const companyId = company(actor);
    const raw = this.store.prisma.db.raw;
    const { term, phone } = merchantSearch(q.search);
    const active = q.active === undefined ? '' : String(q.active),
      activation = q.activationStatus ?? '',
      group = q.group ?? '';
    const found = await this.store.prisma.db.runtime().query(
      raw.sql`WITH listed AS (SELECT m.id, m.name, CASE WHEN NOT m.active THEN 'PAUSED' WHEN m."activationStatus"='ACTIVE' THEN 'ACTIVE'
        WHEN EXISTS (SELECT 1 FROM merchant_invitations i WHERE i."companyId"=m."companyId" AND i."merchantId"=m.id AND i.role='OWNER' AND i."acceptedAt" IS NULL AND i."revokedAt" IS NULL AND i."expiresAt">now()) THEN 'PENDING_ACTIVATION'
        ELSE 'NO_INVITATION' END AS "listStatus"
        FROM merchants m WHERE m."companyId"=${companyId}
        AND (${term}='' OR strpos(lower(translate(regexp_replace(m.name || ' ' || m."contactName", '[ؐ-ًؚ-ٰٟۖ-ۭـ]', '', 'g'), 'أإآةى', 'اااهي')), ${term})>0
          OR (${phone}<>'' AND (strpos(m.phone, ${phone})>0 OR strpos(coalesce(m."secondaryPhone", ''), ${phone})>0)))
        AND (${active}='' OR m.active=(${active}='true'))
        AND (${activation}='' OR m."activationStatus"=${activation}))
      SELECT id, "listStatus" FROM listed WHERE (${group}='' OR "listStatus"=${group})
      ORDER BY name ASC, id ASC LIMIT ${q.pageSize + 1} OFFSET ${(q.page - 1) * q.pageSize}`
        .returnsRow({ id: 'pg/text@1', listStatus: 'pg/text@1' })
        .build(),
    );
    const rows = found.length
      ? await this.store.orm.Merchant.where({ companyId })
          .where((m) => m.id.in(found.map((row) => row.id)))
          .all()
      : [];
    const byId = new Map(rows.map((row) => [row.id, row]));
    const manage = capabilities(actor.role).manageMerchants;
    return page(
      companyId,
      found.flatMap(({ id, listStatus }) => {
        const merchant = byId.get(id);
        return merchant
          ? [{
              ...merchantView(actor, merchant),
              listStatus,
              // Server-reported row actions; the endpoints still decide.
              actions: { edit: manage, inviteOwner: manage && listStatus === 'NO_INVITATION' },
            }]
          : [];
      }),
      q,
    );
  }
  /** OD-43 tab counts with the same company, search and grouping as merchants(). */
  async merchantCounts(actor: TokenPayload, q: BusinessMerchantCountsDto) {
    const companyId = company(actor);
    const raw = this.store.prisma.db.raw;
    const { term, phone } = merchantSearch(q.search);
    const rows = await this.store.prisma.db.runtime().query(
      raw.sql`WITH listed AS (SELECT m.id, m.name, CASE WHEN NOT m.active THEN 'PAUSED' WHEN m."activationStatus"='ACTIVE' THEN 'ACTIVE'
        WHEN EXISTS (SELECT 1 FROM merchant_invitations i WHERE i."companyId"=m."companyId" AND i."merchantId"=m.id AND i.role='OWNER' AND i."acceptedAt" IS NULL AND i."revokedAt" IS NULL AND i."expiresAt">now()) THEN 'PENDING_ACTIVATION'
        ELSE 'NO_INVITATION' END AS "listStatus"
        FROM merchants m WHERE m."companyId"=${companyId}
        AND (${term}='' OR strpos(lower(translate(regexp_replace(m.name || ' ' || m."contactName", '[ؐ-ًؚ-ٰٟۖ-ۭـ]', '', 'g'), 'أإآةى', 'اااهي')), ${term})>0
          OR (${phone}<>'' AND (strpos(m.phone, ${phone})>0 OR strpos(coalesce(m."secondaryPhone", ''), ${phone})>0))))
      SELECT "listStatus", count(*)::int AS count FROM listed GROUP BY "listStatus"`
        .returnsRow({ listStatus: 'pg/text@1', count: 'pg/int4@1' })
        .build(),
    );
    const counts = Object.fromEntries(
      MERCHANT_LIST_GROUPS.map((group) => [
        group,
        rows.find((row) => row.listStatus === group)?.count ?? 0,
      ]),
    ) as Record<MerchantListGroup, number>;
    return { companyId, total: rows.reduce((sum, row) => sum + row.count, 0), counts };
  }
  async merchant(actor: TokenPayload, id: string) {
    const companyId = company(actor);
    const merchant = await this.store.orm.Merchant.where({
      companyId,
      id,
    }).first();
    if (!merchant) throw new NotFoundException('Merchant not found');
    const rows = await this.store.prisma.db.runtime().query(
      this.store.prisma.db.raw
        .sql`SELECT count(*)::int AS total,count(*) FILTER (WHERE status='DELIVERED')::int AS delivered,count(*) FILTER (WHERE status IN ('RETURN_IN_PROGRESS','RETURNED_TO_WAREHOUSE','RETURNED_TO_MERCHANT','RETURNED'))::int AS returns FROM shipments WHERE "companyId"=${companyId} AND "merchantId"=${id}`
        .returnsRow({
          total: 'pg/int4@1',
          delivered: 'pg/int4@1',
          returns: 'pg/int4@1',
        })
        .build(),
    );
    const statistics = rows[0];
    return {
      companyId,
      merchant: merchantView(actor, merchant),
      statistics,
      balances: capabilities(actor.role).viewFinance
        ? await this.ledger.balances(companyId, id)
        : [],
      // OD-50: invitations are COMPANY_ADMIN data (OD-14), so only admins get the journey.
      ...(actor.role === 'COMPANY_ADMIN'
        ? {
            journey: deriveMerchantJourney({
              activationStatus: merchant.activationStatus,
              legacyActivation: merchant.legacyActivation,
              active: merchant.active,
              invitation: await this.ownerInvitation(companyId, id),
              parcels: statistics?.total ?? 0,
            }),
          }
        : {}),
    };
  }
  private async ownerInvitation(companyId: string, merchantId: string) {
    const now = Temporal.Now.instant();
    const rows = await this.store.orm.MerchantInvitation.where({
      companyId,
      merchantId,
      role: 'OWNER',
    })
      .select('id', 'acceptedAt', 'revokedAt', 'expiresAt')
      .orderBy((row) => row.createdAt.desc())
      .limit(200)
      .all();
    return ownerInvitationState(
      rows.map((row) => ({
        id: row.id,
        accepted: row.acceptedAt !== null,
        revoked: row.revokedAt !== null,
        expired: Temporal.Instant.compare(row.expiresAt, now) <= 0,
      })),
    );
  }
  async saveMerchant(
    actor: TokenPayload,
    input: MerchantInputDto | MerchantEditDto,
    id?: string,
  ) {
    coordinates(input.latitude, input.longitude);
    const result = await this.store.write(
      actor,
      'manageMerchants',
      id ? 'merchant.edit' : 'merchant.create',
      async (tx, companyId) => {
        const currency = await companyCurrency(tx, companyId, input.currency);
        const data = {
          name: input.name,
          contactName: input.contactName,
          phone: input.phone,
          secondaryPhone: input.secondaryPhone ?? null,
          // OD-45: city/pickupAddress stay required and compatible.
          ...merchantPickupAddress(input),
          latitude: input.latitude ?? null,
          longitude: input.longitude ?? null,
          notes: input.notes ?? null,
          active: input.active ?? true,
          currency,
          deliveryFeeMinor: money(input.deliveryFee, currency),
          returnFeeMinor: money(input.returnFee, currency),
          returnFeePolicy: input.returnFeePolicy ?? 'ON_MERCHANT_HANDOFF',
          serviceFeeMinor: money(input.serviceFee, currency),
          feePayer: input.feePayer,
          paymentNotes: input.paymentNotes ?? null,
        };
        if (id) {
          const old = await tx.orm.public.Merchant.where({
            companyId,
            id,
          }).first();
          if (!old) throw new NotFoundException('Merchant not found');
          if (!('revision' in input))
            throw new BadRequestException('Revision required');
          assertRevision(old.revision, input.revision);
          await tx.orm.public.Merchant.where({
            companyId,
            id,
            revision: old.revision,
          }).update({ ...data, revision: old.revision + 1 });
          return id;
        }
        const created = await tx.orm.public.Merchant.create({ companyId, ...data });
        // OD-104: a new merchant starts with the company default plan, approved with its agreement.
        await this.pricing.initialFromDefault(tx, companyId, created, actor.sub);
        return created.id;
      },
    );
    const response = await this.merchant(actor, result);
    return { companyId: response.companyId, merchant: response.merchant };
  }
  async drivers(actor: TokenPayload, q: PageDto) {
    const companyId = company(actor);
    let query = this.store.orm.Worker.where({ companyId });
    // Pickers ask for eligible drivers only; suspended drivers never qualify.
    if (q.active === true)
      query = query.where((w) => not(w.status.eq('SUSPENDED'))).where(w => w.offboardedAt.isNull());
    if (q.search)
      query = query.where((w) =>
        or(
          w.fullName.ilike(pattern(q.search!)),
          w.phone.ilike(pattern(q.search!)),
        ),
      );
    return page(
      companyId,
      await query
        .select('id', 'companyId', 'fullName', 'phone', 'status', 'vehicleId')
        .orderBy([(w) => w.fullName.asc(), (w) => w.id.asc()])
        .offset((q.page - 1) * q.pageSize)
        .limit(q.pageSize + 1)
        .all(),
      q,
    );
  }
  /** OD-26 parcel list: shared filter, total, names and per-row actions. */
  async parcels(actor: TokenPayload, q: ParcelListDto) {
    const companyId = company(actor);
    const filter = shipmentFilter(companyId, q);
    const raw = this.store.prisma.db.raw;
    const [rows, totals] = await Promise.all([
      this.store.orm.Shipment.where(filter)
        .orderBy([
          (s) => (q.direction === 'asc' ? s[q.sort].asc() : s[q.sort].desc()),
          (s) => (q.direction === 'asc' ? s.id.asc() : s.id.desc()),
        ])
        .offset((q.page - 1) * q.pageSize)
        .limit(q.pageSize + 1)
        .all(),
      this.store.prisma.db.runtime().query(
        raw.sql`WITH scoped AS (${scopedShipmentsSql(raw, companyId, q)}) SELECT count(*)::int AS total FROM scoped`
          .returnsRow({ total: 'pg/int4@1' })
          .build(),
      ),
    ]);
    const visible = rows.slice(0, q.pageSize);
    const ids = (values: (string | null)[]) => [
      ...new Set(values.filter((value): value is string => !!value)),
    ];
    const merchantIds = ids(visible.map((row) => row.merchantId));
    const workerIds = ids(visible.map((row) => row.workerId));
    const [merchants, workers] = await Promise.all([
      merchantIds.length
        ? this.store.orm.Merchant.where({ companyId })
            .where((m) => m.id.in(merchantIds))
            .select('id', 'name')
            .all()
        : [],
      workerIds.length
        ? this.store.orm.Worker.where({ companyId })
            .where((w) => w.id.in(workerIds))
            .select('id', 'fullName')
            .all()
        : [],
    ]);
    const merchantNames = new Map(merchants.map((m) => [m.id, m.name]));
    const driverNames = new Map(workers.map((w) => [w.id, w.fullName]));
    return {
      ...page(
        companyId,
        rows.map((row) => ({
          ...wire(row),
          merchantName: (row.merchantId && merchantNames.get(row.merchantId)) || null,
          driverName: (row.workerId && driverNames.get(row.workerId)) || null,
          actions: rowActions(
            actor.role,
            row,
            this.deliveryRequiresCollection(row),
          ),
        })),
        q,
      ),
      total: totals[0]?.total ?? 0,
    };
  }
  /** OD-26 status tab counts under the same filters as the list. */
  async statusCounts(actor: TokenPayload, q: StatusCountsQueryDto) {
    const companyId = company(actor);
    const raw = this.store.prisma.db.raw;
    const rows = await this.store.prisma.db.runtime().query(
      raw.sql`WITH scoped AS (${scopedShipmentsSql(raw, companyId, q)}) SELECT status::text AS status,count(*)::int AS count FROM scoped GROUP BY status`
        .returnsRow({ status: 'pg/text@1', count: 'pg/int4@1' })
        .build(),
    );
    const count = (status: string) =>
      rows.find((row) => row.status === status)?.count ?? 0;
    return {
      companyId,
      total: rows.reduce((sum, row) => sum + row.count, 0),
      statuses: REACHABLE_STATUSES.map((status) => ({ status, count: count(status) })),
      legacy: LEGACY_STATUSES.filter((status) => count(status) > 0).map(
        (status) => ({ status, count: count(status) }),
      ),
    };
  }
  async find(tx: ParcelTransaction, id: string, companyId: string) {
    const parcel = await tx.orm.public.Shipment.where({
      companyId,
      id,
    }).first();
    if (!parcel) throw new NotFoundException('Parcel not found');
    return parcel;
  }
  async details(actor: TokenPayload, id: string) {
    const companyId = company(actor);
    const parcel = await this.store.orm.Shipment.where({
      companyId,
      id,
    }).first();
    if (!parcel) throw new NotFoundException('Parcel not found');
    const [merchant, collection, returnRecord, events, attempts, worker] =
      await Promise.all([
        parcel.merchantId
          ? this.store.orm.Merchant.where({
              companyId,
              id: parcel.merchantId,
            }).first()
          : null,
        this.store.orm.CodCollection.where({ companyId, shipmentId: id })
          .include('remittance', (r) => r.where({ companyId }))
          .first(),
        this.store.orm.ParcelReturn.where({
          companyId,
          shipmentId: id,
        }).first(),
        this.store.orm.ShipmentHistory.where({ shipmentId: id })
          .where((h) => h.shipment.some((s) => s.companyId.eq(companyId)))
          .orderBy([(e) => e.occurredAt.desc(), (e) => e.sequence.desc(), (e) => e.id.desc()])
          .limit(100)
          .all(),
        this.store.orm.ParcelAttempt.where({ companyId, shipmentId: id })
          .orderBy([(e) => e.createdAt.desc(), (e) => e.id.desc()])
          .limit(100)
          .all(),
        parcel.workerId
          ? this.store.orm.Worker.where({ companyId, id: parcel.workerId })
              .select('id', 'fullName', 'phone', 'status')
              .first()
          : null,
      ]);
    const actors = await this.store.actors(companyId, [
      parcel.responsibleActorId,
      ...events.map((event) => event.actorId),
    ]);
    const requiresCollection = this.deliveryRequiresCollection(parcel);
    // OD-234: staff only, and only when relevant, so switch-off companies
    // without custody events see the same response as before.
    const custody = await custodyView(this.store.orm, parcel, events, actors);
    // OD-235: proof metadata for COMPANY_ADMIN and OPERATIONS only, when one exists.
    const proof =
      this.proofs && capabilities(actor.role).viewProofs
        ? await this.proofs.staffView(companyId, parcel.id)
        : null;
    return {
      companyId,
      ...(custody ? { custody } : {}),
      ...(proof ? { proof } : {}),
      parcel: wire(parcel),
      responsibleActor:
        (parcel.responsibleActorId && actors.get(parcel.responsibleActorId)) ||
        null,
      merchant: merchant ? merchantView(actor, merchant) : null,
      collection:
        capabilities(actor.role).viewFinance && collection
          ? collectionWire(collection)
          : null,
      returnRecord,
      events: presentHistory(events, actors),
      attempts,
      worker,
      allowedTransitions: (TRANSITIONS[parcel.status] ?? []).filter(
        (status) =>
          (capabilities(actor.role).manageParcels ||
            RECEIVING_STATUSES.includes(status)) &&
          !(
            status === 'DELIVERED' &&
            requiresCollection &&
            actor.role !== 'COMPANY_ADMIN'
          ),
      ),
      capabilities: capabilities(actor.role),
      // OD-37: the same server-side action rules the list rows use.
      actions: rowActions(actor.role, parcel, requiresCollection),
      // OD-156: the web shows the collection dialog (COMPANY_ADMIN) when true.
      deliveryRequiresCollection: requiresCollection,
    };
  }
  async events(actor: TokenPayload, id: string, q: PageDto) {
    const companyId = company(actor);
    if (
      !(await this.store.orm.Shipment.where({ companyId, id })
        .select('id')
        .first())
    )
      throw new NotFoundException('Parcel not found');
    return page(
      companyId,
      await this.store.history(
        companyId,
        await this.store.orm.ShipmentHistory.where({ shipmentId: id })
          .where((h) => h.shipment.some((s) => s.companyId.eq(companyId)))
          .orderBy([(e) => e.occurredAt.desc(), (e) => e.sequence.desc(), (e) => e.id.desc()])
          .offset((q.page - 1) * q.pageSize)
          .limit(q.pageSize + 1)
          .all(),
      ),
      q,
    );
  }
  async zones(actor: TokenPayload, q: PageDto) {
    const companyId = company(actor, 'manageParcels');
    const rows = await this.store.orm.DeliveryZone.where({
      companyId,
      active: true,
    })
      .orderBy([
        (zone) => zone.city.asc(),
        (zone) => zone.name.asc(),
        (zone) => zone.id.asc(),
      ])
      .offset((q.page - 1) * q.pageSize)
      .limit(q.pageSize + 1)
      .all();
    return page(
      companyId,
      rows.map(({ baseFeeMinor, ...zone }) => ({
        ...zone,
        baseFee: amount(baseFeeMinor, zone.currency),
      })),
      q,
    );
  }
  /** Staff price preview; same engine and version check as merchant parcels. */
  async quote(actor: TokenPayload, input: ParcelQuoteDto) {
    const companyId = company(actor, 'manageParcels');
    const result = await this.pricing.quoteDestination(
      companyId,
      input.merchantId,
      { zoneId: input.zoneId, localityId: input.localityId ?? null },
      input.finalCustomerAmount,
    );
    return { companyId, quote: result.preview };
  }
  async saveParcel(
    actor: TokenPayload,
    input: ParcelInputDto | ParcelEditDto,
    id?: string,
  ) {
    coordinates(input.latitude, input.longitude);
    const result = await this.store.write(
      actor,
      'manageParcels',
      id ? 'parcel.edit' : 'parcel.create',
      async (tx, companyId) => {
        const merchant = await tx.orm.public.Merchant.where({
          companyId,
          id: input.merchantId,
          active: true,
        }).first();
        if (!merchant) throw new NotFoundException('Active merchant not found');
        assertActiveMerchant(merchant);
        const old = id ? await this.find(tx, id, companyId) : null;
        if (old) {
          // D1: legacy snapshots stay fixed; they are never re-priced by an edit.
          if (old.pricingMode !== 'FINAL_INCLUSIVE')
            throw new ConflictException(
              'Parcels priced before zone pricing keep their stored fees and cannot be edited',
            );
          if (old.status !== 'CREATED')
            throw new ConflictException('Only new parcels may be edited');
          if (!('revision' in input))
            throw new BadRequestException('Revision required');
          assertRevision(old.revision, input.revision);
        }
        const merchantChanged = !!old && old.merchantId !== merchant.id;
        if (
          merchantChanged &&
          (old.custody !== 'MERCHANT' ||
            old.locationSource !== 'MERCHANT_ADDRESS')
        )
          throw new ConflictException(
            'Merchant cannot be changed after an operational handoff',
          );
        // OD-105: a listed destination town determines the zone; outside every zone is refused.
        const zoneId = await this.pricing.resolveZone(tx, companyId, {
          zoneId: input.zoneId,
          localityId: input.destinationLocalityId ?? null,
          locality: input.destinationLocality ?? null,
        });
        const quote = await this.pricing.quote(
          companyId,
          merchant.id,
          zoneId,
          input.finalCustomerAmount,
          tx,
          // OD-107: an edit re-prices with the parcel's original pricing version.
          old && !merchantChanged
            ? { original: { merchantPricingVersionId: old.merchantPricingVersionId, createdAt: old.createdAt } }
            : {},
        );
        if (quote.preview.pricingVersion !== input.pricingVersion)
          throw new ConflictException(
            'Pricing changed; review the current quote before saving',
          );
        try {
          requireCollectionMode(quote.snapshot.codMinor, input.collectionMode);
        } catch (error) {
          if (error instanceof MerchantWorkflowError)
            throw new BadRequestException(error.message);
          throw error;
        }
        const keepReturnTerms = !!old && !merchantChanged;
        const data = {
          ...quote.snapshot,
          merchantId: merchant.id,
          merchantReference: input.merchantReference ?? null,
          recipientName: input.recipientName,
          recipientPhone: input.recipientPhone,
          secondaryPhone: input.secondaryPhone ?? null,
          city: quote.preview.city,
          ...parcelAddress(input),
          latitude: input.latitude ?? null,
          longitude: input.longitude ?? null,
          instructions: input.instructions ?? null,
          customerNotes: input.customerNotes ?? null,
          description: input.description,
          pieces: input.pieces,
          weight: input.weight ?? null,
          declaredValueMinor: input.declaredValue
            ? money(input.declaredValue, quote.snapshot.currency)
            : null,
          collectionMode: input.collectionMode,
          returnFeeMinor: keepReturnTerms
            ? old.returnFeeMinor
            : quote.snapshot.returnFeeMinor,
          returnFeePolicy: keepReturnTerms
            ? old.returnFeePolicy
            : quote.snapshot.returnFeePolicy,
          notes: input.notes ?? null,
          scheduledAt: input.scheduledAt ? instant(input.scheduledAt) : null,
          priority: input.priority ?? ('NORMAL' as const),
          responsibleActorId: actor.sub,
          ...(merchantChanged
            ? {
                locationLabel: merchant.pickupAddress,
                locationSource: 'MERCHANT_ADDRESS',
                locationUpdatedAt: now(),
              }
            : {}),
        };
        let parcel: ParcelRow;
        if (old) {
          await tx.orm.public.Shipment.where({
            companyId,
            id: old.id,
            revision: old.revision,
          }).update({ ...data, revision: old.revision + 1 });
          parcel = await this.find(tx, old.id, companyId);
        } else
          parcel = await tx.orm.public.Shipment.create({
            companyId,
            requestedBy: actor.sub,
            trackingNumber: generateTrackingNumber(),
            locationLabel: merchant.pickupAddress,
            locationSource: 'MERCHANT_ADDRESS',
            locationUpdatedAt: now(),
            ...data,
          });
        await this.store.event(
          tx,
          parcel,
          actor,
          old ? 'PARCEL_EDITED' : 'PARCEL_CREATED',
          old ? editNote(historyView(old), historyView(parcel)) : undefined,
        );
        return parcel.id;
      },
    );
    return this.parcelResult(actor, result);
  }
  async parcelResult(actor: TokenPayload, id: string) {
    const result = await this.details(actor, id);
    return { companyId: result.companyId, parcel: result.parcel };
  }
  async change(
    tx: ParcelTransaction,
    actor: TokenPayload,
    parcel: ParcelRow,
    target: string,
    note?: string,
    internal = false,
    warehouse?: ReceivingWarehouse,
    /** OD-247: an approved merchant cancellation (a return) is a cancellation for the driver. */
    cancelled = false,
  ) {
    status(target);
    assertTransition(parcel.status, target);
    if (RECEIVING_STATUSES.includes(target) && !warehouse)
      throw new BadRequestException('Choose the receiving warehouse');
    if (
      !internal &&
      [
        'ASSIGNED',
        'RETURN_IN_PROGRESS',
        'RETURNED_TO_WAREHOUSE',
        'RETURNED_TO_MERCHANT',
      ].includes(target)
    )
      throw new BadRequestException(
        'Use the dedicated assignment or return action',
      );
    if (
      ['OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED_DELIVERY'].includes(target) &&
      !parcel.workerId
    )
      throw new ConflictException('Assign a company driver first');
    if (target === 'FAILED_DELIVERY' && !note?.trim())
      throw new BadRequestException('Failure reason is required');
    const custody =
      target === 'DELIVERED'
        ? 'CUSTOMER'
        : target === 'RETURNED_TO_MERCHANT'
          ? 'MERCHANT'
          : ['AT_WAREHOUSE', 'RETURNED_TO_WAREHOUSE'].includes(target)
            ? 'WAREHOUSE'
            : target === 'OUT_FOR_DELIVERY'
              ? 'DRIVER'
              : target === 'RECEIVED_FROM_MERCHANT'
                ? 'COMPANY'
                : parcel.custody;
    const locationLabel =
      target === 'DELIVERED'
        ? parcel.destination
        : target === 'OUT_FOR_DELIVERY'
          ? 'Assigned driver custody'
          : target === 'RETURNED_TO_MERCHANT'
            ? 'Verified merchant handoff'
            : target === 'RECEIVED_FROM_MERCHANT'
              ? 'Received from merchant'
              : ['AT_WAREHOUSE', 'RETURNED_TO_WAREHOUSE'].includes(target)
                ? 'Company warehouse'
                : parcel.locationLabel;
    await tx.orm.public.Shipment.where({
      id: parcel.id,
      companyId: parcel.companyId,
      revision: parcel.revision,
    }).update({
      status: target,
      revision: parcel.revision + 1,
      custody,
      locationLabel: warehouse?.name ?? locationLabel,
      locationSource: warehouse
        ? 'WAREHOUSE'
        : target === 'DELIVERED'
          ? 'VERIFIED_DELIVERY'
          : target === 'RETURNED_TO_MERCHANT'
            ? 'VERIFIED_RETURN_HANDOFF'
            : 'OPERATIONAL_EVENT',
      ...(warehouse ? { warehouseId: warehouse.id } : {}),
      locationUpdatedAt: now(),
      responsibleActorId: actor.sub,
      ...(target === 'DELIVERED' ? { deliveredAt: now() } : {}),
      ...(target === 'RETURNED_TO_MERCHANT' ? { returnedAt: now() } : {}),
    });
    const updated = await this.find(tx, parcel.id, parcel.companyId);
    await this.store.event(
      tx,
      updated,
      actor,
      'STATUS_CHANGED',
      note,
      parcel.status,
      undefined,
      undefined,
      cancelled,
    );
    if (target === 'DELIVERED')
      await this.ledger.charge(tx, updated, actor, 'DELIVERY_FEE');
    if (target === 'RETURNED_TO_MERCHANT')
      await this.ledger.charge(tx, updated, actor, 'RETURN_FEE');
    return updated;
  }
  async transition(actor: TokenPayload, id: string, input: TransitionDto) {
    if (input.status === 'DELIVERED' && this.codDeliveryEnforced())
      return this.deliverWithCollection(actor, id, input);
    await this.store.write(
      actor,
      RECEIVING_STATUSES.includes(input.status)
        ? 'warehouseOperations'
        : 'manageParcels',
      'inflight',
      async (tx, companyId) => {
        const parcel = await this.find(tx, id, companyId);
        assertRevision(parcel.revision, input.revision);
        if (input.status === 'DELIVERED' || input.status === 'FAILED_DELIVERY')
          await this.recordAttempt(
            tx,
            actor,
            parcel,
            input.status === 'DELIVERED' ? 'DELIVERED' : 'FAILED',
            input.status === 'FAILED_DELIVERY' ? input.note : undefined,
            input.note,
          );
        else
          await this.change(
            tx,
            actor,
            parcel,
            input.status,
            input.note,
            false,
            RECEIVING_STATUSES.includes(input.status)
              ? await this.receivingWarehouse(tx, companyId, input.warehouseId)
              : undefined,
          );
      },
    );
    return this.parcelResult(actor, id);
  }
  private async receivingWarehouse(
    tx: ParcelTransaction,
    companyId: string,
    id: string | undefined,
  ): Promise<ReceivingWarehouse> {
    if (!id) throw new BadRequestException('Choose the receiving warehouse');
    // Share-locks the row so a concurrent archive cannot slip in before commit.
    if (!(await lockLinkableWarehouse(this.store.prisma, tx, id, companyId)))
      throw new NotFoundException('Active warehouse not found');
    const warehouse = await tx.orm.public.Warehouse.where({ id, companyId })
      .select('id', 'name')
      .first();
    if (!warehouse) throw new NotFoundException('Active warehouse not found');
    return warehouse;
  }
  async assignment(actor: TokenPayload, id: string, input: AssignmentDto) {
    await this.store.write(actor, 'manageParcels', 'inflight', (tx, companyId) =>
      this.assignIn(tx, actor, companyId, id, input),
    );
    return this.parcelResult(actor, id);
  }
  /**
   * BR-107: each parcel is checked and written in its own transaction with
   * the single-parcel assignment rules; failures are reported per parcel.
   */
  async bulkAssignment(actor: TokenPayload, input: BulkAssignmentDto) {
    const companyId = company(actor, 'manageParcels');
    if (new Set(input.items.map((item) => item.id)).size !== input.items.length)
      throw new BadRequestException('Each parcel may appear only once');
    const driver = await this.store.orm.Worker.where({
      companyId,
      id: input.workerId,
    })
      .select('id', 'status', 'offboardedAt', 'licenseExpiresOn')
      .first();
    if (!driver || driver.status === 'SUSPENDED' || driver.offboardedAt)
      throw new NotFoundException('Eligible company driver not found');
    assertLicenseNotExpired(driver);
    const results: BulkAssignmentResult[] = [];
    for (const item of input.items) {
      try {
        const parcel = await this.store.write(
          actor,
          'manageParcels',
          'inflight',
          async (tx, writeCompanyId) => {
            await this.assignIn(tx, actor, writeCompanyId, item.id, {
              revision: item.revision,
              workerId: input.workerId,
              note: input.note,
            });
            return this.find(tx, item.id, writeCompanyId);
          },
        );
        results.push({
          id: item.id,
          ok: true,
          status: parcel.status,
          revision: parcel.revision,
        });
      } catch (error) {
        if (!(error instanceof HttpException)) throw error;
        results.push({
          id: item.id,
          ok: false,
          error: { statusCode: error.getStatus(), message: error.message },
        });
      }
    }
    const succeeded = results.filter((result) => result.ok).length;
    return {
      companyId,
      workerId: input.workerId,
      succeeded,
      failed: results.length - succeeded,
      results,
    };
  }
  private async assignIn(
    tx: ParcelTransaction,
    actor: TokenPayload,
    companyId: string,
    id: string,
    input: AssignmentDto,
  ) {
    {
      const parcel = await this.find(tx, id, companyId);
      assertRevision(parcel.revision, input.revision);
      if (!ASSIGNABLE_STATUSES.includes(parcel.status))
        throw new ConflictException('Parcel cannot be assigned in this state');
      if (parcel.custody === 'DRIVER' && parcel.workerId !== input.workerId)
        throw new ConflictException(
          'Record the current driver handback before reassigning the parcel',
        );
      const driver = await tx.orm.public.Worker.where({
        companyId,
        id: input.workerId,
      })
        .select('id', 'status', 'fullName', 'offboardedAt', 'licenseExpiresOn')
        .first();
      if (!driver || driver.status === 'SUSPENDED' || driver.offboardedAt)
        throw new NotFoundException('Eligible company driver not found');
      assertLicenseNotExpired(driver);
      const previousDriver = parcel.workerId
        ? await tx.orm.public.Worker.where({ companyId, id: parcel.workerId })
            .select('id', 'fullName')
            .first()
        : null;
      await tx.orm.public.Shipment.where({
        companyId,
        id,
        revision: parcel.revision,
      }).update({
        workerId: driver.id,
        status: 'ASSIGNED',
        revision: parcel.revision + 1,
        responsibleActorId: actor.sub,
      });
      await this.store.event(
        tx,
        await this.find(tx, id, companyId),
        actor,
        'DRIVER_ASSIGNED',
        input.note,
        parcel.status,
        {
          oldWorkerId: parcel.workerId,
          newWorkerId: driver.id,
          oldWorkerName: previousDriver?.fullName ?? null,
          newWorkerName: driver.fullName,
        },
      );
    }
  }
  async attempt(actor: TokenPayload, id: string, input: AttemptDto) {
    if (input.outcome === 'DELIVERED' && this.codDeliveryEnforced())
      return this.deliverWithCollection(actor, id, input);
    await this.store.write(actor, 'manageParcels', 'inflight', async (tx, companyId) => {
      const parcel = await this.find(tx, id, companyId);
      assertRevision(parcel.revision, input.revision);
      await this.recordAttempt(
        tx,
        actor,
        parcel,
        input.outcome,
        input.reason,
        input.note,
      );
    });
    return this.parcelResult(actor, id);
  }
  /**
   * OD-144, OD-155..OD-159 (flag on): a staff DELIVERED from /transition or
   * /attempts. Nothing to collect: today's delivery for every role allowed
   * today. Otherwise COMPANY_ADMIN with { amount, currency, method,
   * idempotencyKey } (else 409 COD_REQUIRED), with the driver endpoint's order
   * of checks under the company lock: key, parcel, revision, status, merchant,
   * currency, exact amount, no collection; then recordAttempt(DELIVERED) and
   * recordCodCollection() (driver = parcel.workerId, recorded by the admin)
   * and the MonetaryRequest, all in one transaction.
   */
  private async deliverWithCollection(
    actor: TokenPayload,
    id: string,
    input: TransitionDto | AttemptDto,
  ) {
    const note = input.note || undefined;
    const idempotency: Idempotency | undefined = input.idempotencyKey
      ? {
          key: input.idempotencyKey,
          payloadHash: deliveryPayloadHash('STAFF_DELIVERED', actor.sub, id, {
            revision: input.revision,
            note: note ?? null,
            amount: input.amount ?? null,
            currency: input.currency ?? null,
            method: input.method ?? null,
          }),
        }
      : undefined;
    try {
      await this.store.write(
        actor,
        'manageParcels',
        'inflight',
        async (tx, companyId) => {
          // The key is checked before the revision, so a retry replays.
          if (idempotency && (await replays(tx, companyId, idempotency)))
            return;
          const parcel = await this.find(tx, id, companyId);
          assertRevision(parcel.revision, input.revision);
          assertTransition(parcel.status, 'DELIVERED');
          const total = collectionTotal(
            parcel.codMinor,
            parcel.deliveryFeeMinor,
            parcel.serviceFeeMinor,
            parcel.feePayer,
            parcel.pricingMode,
          );
          if (total === 0n) {
            await this.recordAttempt(
              tx,
              actor,
              parcel,
              'DELIVERED',
              undefined,
              note,
            );
            return;
          }
          const { amount: paid, currency, method } = input;
          if (
            actor.role !== 'COMPANY_ADMIN' ||
            paid === undefined ||
            currency === undefined ||
            method === undefined ||
            !idempotency
          )
            throw codRequired();
          await assertCollectible(tx, parcel, total, {
            amount: paid,
            currency,
          });
          await this.recordAttempt(
            tx,
            actor,
            parcel,
            'DELIVERED',
            undefined,
            note,
          );
          const delivered = await this.find(tx, id, companyId);
          const collectionId = await recordCodCollection(
            this.store,
            tx,
            companyId,
            delivered,
            actor,
            { amount: paid, method, notes: note },
          );
          await tx.orm.public.MonetaryRequest.create({
            companyId,
            key: idempotency.key,
            payloadHash: idempotency.payloadHash,
            resultId: collectionId,
          });
        },
      );
    } catch (error: unknown) {
      // Backstop for the unique (companyId, key) index: the same request that
      // won meanwhile is a replay; a different one is IDEMPOTENCY_KEY_REUSED.
      if (
        !(error instanceof ConflictException) ||
        !idempotency ||
        !(await this.store.prisma.db.transaction((tx) =>
          replays(tx, company(actor), idempotency),
        ))
      )
        throw error;
    }
    return this.parcelResult(actor, id);
  }
  /** Shared by the staff attempt/transition actions and the driver API (PR-3). */
  async recordAttempt(
    tx: ParcelTransaction,
    actor: TokenPayload,
    parcel: ParcelRow,
    outcome: 'FAILED' | 'DELIVERED',
    reason?: string,
    note?: string,
  ) {
    if (outcome === 'FAILED' && !reason?.trim())
      throw new BadRequestException('Failure reason is required');
    const target = outcome === 'DELIVERED' ? 'DELIVERED' : 'FAILED_DELIVERY';
    assertTransition(parcel.status, target);
    await tx.orm.public.ParcelAttempt.create({
      companyId: parcel.companyId,
      shipmentId: parcel.id,
      outcome,
      reason: reason ?? null,
      note: note ?? null,
      actorId: actor.sub,
    });
    await tx.orm.public.Shipment.where({
      companyId: parcel.companyId,
      id: parcel.id,
    }).update({ attemptCount: parcel.attemptCount + 1 });
    await this.change(tx, actor, parcel, target, reason ?? note);
  }
  async location(actor: TokenPayload, id: string, input: LocationDto) {
    await this.store.write(
      actor,
      'warehouseOperations',
      'inflight',
      async (tx, companyId) => {
        const parcel = await this.find(tx, id, companyId);
        if (
          actor.role === 'WAREHOUSE' &&
          input.custody !== 'WAREHOUSE' &&
          !(parcel.custody === 'WAREHOUSE' && input.custody === 'DRIVER')
        )
          throw new ForbiddenException('Warehouse custody action required');
        assertRevision(parcel.revision, input.revision);
        if (
          [
            'DELIVERED',
            'RETURNED_TO_MERCHANT',
            'CANCELLED',
            'RETURNED',
          ].includes(parcel.status)
        )
          throw new ConflictException('Terminal parcel custody is fixed');
        if (input.custody === 'CUSTOMER' || input.custody === 'MERCHANT')
          throw new BadRequestException(
            'Use completion or merchant return for this custody',
          );
        if (input.custody === 'DRIVER' && !parcel.workerId)
          throw new ConflictException('Assign a driver first');
        // OD-241: no field hand-over to a driver whose license has expired.
        if (input.custody === 'DRIVER' && parcel.workerId)
          assertLicenseNotExpired(
            (await tx.orm.public.Worker.where({ companyId, id: parcel.workerId }).select('licenseExpiresOn').first()) ?? {},
          );
        if (
          input.custody === 'WAREHOUSE' &&
          ![
            'AT_WAREHOUSE',
            'RETURNED_TO_WAREHOUSE',
            'ASSIGNED',
            'FAILED_DELIVERY',
            'RETURN_IN_PROGRESS',
          ].includes(parcel.status)
        )
          throw new ConflictException('Record warehouse receipt first');
        await tx.orm.public.Shipment.where({
          companyId,
          id,
          revision: parcel.revision,
        }).update({
          custody: input.custody,
          locationLabel: input.locationLabel,
          locationSource: input.locationSource,
          locationUpdatedAt: now(),
          responsibleActorId: actor.sub,
          revision: parcel.revision + 1,
        });
        const moved = await this.find(tx, id, companyId);
        await this.store.event(tx, moved, actor, 'CUSTODY_RECORDED', input.note);
        // OD-234: with the switch on, placing the parcel with its driver is not
        // a receipt confirmation; the driver confirms or an admin overrides.
        if (input.custody === 'DRIVER' && (await custodySwitchOn(tx, companyId)))
          await placeCustodyHold(tx, moved, actor.sub);
      },
    );
    return this.parcelResult(actor, id);
  }
  /**
   * OD-231: the company administrator records that the assigned driver holds
   * the parcel when the driver cannot confirm (OD-03 exception, decision 1.3).
   * Same states as a driver confirmation: ASSIGNED or FAILED_DELIVERY with an
   * assigned driver, not already in DRIVER custody. One CUSTODY_RECORDED
   * history row with the administrator, the reason and source ADMIN_OVERRIDE.
   */
  async custodyOverride(
    actor: TokenPayload,
    id: string,
    input: CustodyOverrideDto,
  ) {
    await this.store.write(
      actor,
      'overrideCustody',
      'inflight',
      async (tx, companyId) => {
        const parcel = await this.find(tx, id, companyId);
        assertRevision(parcel.revision, input.revision);
        if (!parcel.workerId) throw new ConflictException('Assign a driver first');
        // OD-234: a staff move under the switch still waits for confirmation.
        if (
          parcel.custody === 'DRIVER' &&
          !((await custodySwitchOn(tx, companyId)) &&
            (await custodyHeld(tx.orm.public, parcel)))
        )
          throw new ConflictException('The assigned driver already holds this parcel');
        if (!['ASSIGNED', 'FAILED_DELIVERY'].includes(parcel.status))
          throw new ConflictException('Custody cannot be handed over in this status');
        await tx.orm.public.Shipment.where({
          companyId,
          id,
          revision: parcel.revision,
        }).update({
          custody: 'DRIVER',
          locationLabel: 'Assigned driver custody',
          locationSource: 'MANUAL_HANDOFF',
          locationUpdatedAt: now(),
          responsibleActorId: actor.sub,
          revision: parcel.revision + 1,
        });
        await this.store.event(
          tx,
          await this.find(tx, id, companyId),
          actor,
          'CUSTODY_RECORDED',
          input.reason,
          undefined,
          undefined,
          'ADMIN_OVERRIDE',
        );
        await releaseCustodyHold(tx, parcel);
      },
    );
    return this.parcelResult(actor, id);
  }
  async returns(actor: TokenPayload, q: PageDto) {
    const companyId = company(actor);
    businessDateRange(q);
    let query = this.store.orm.ParcelReturn.where({ companyId });
    if (q.status) query = query.where({ status: q.status });
    if (q.reason) query = query.where({ reason: q.reason });
    query = query.where((r) =>
      r.shipment.some(
        shipmentFilter(companyId, {
          ...q,
          from: undefined,
          to: undefined,
          collectable: undefined,
        }),
      ),
    );
    if (q.from) query = query.where((r) => r.createdAt.gte(businessInstant(q.from!)));
    if (q.to) query = query.where((r) => r.createdAt.lte(businessInstant(q.to!, true)));
    const rows = await query
      .include('shipment', (s) =>
        s.where({ companyId }).select(...RETURN_PARCEL_FIELDS),
      )
      .orderBy([(r) => r.createdAt.desc(), (r) => r.id.desc()])
      .offset((q.page - 1) * q.pageSize)
      .limit(q.pageSize + 1)
      .all();
    return page(
      companyId,
      rows.map(({ shipment, ...row }) => ({
        ...row,
        parcel: shipment ? wire(shipment) : null,
      })),
      q,
    );
  }
  async startReturn(actor: TokenPayload, input: ReturnInputDto) {
    await this.store.write(actor, 'manageReturns', 'inflight', async (tx, companyId) => {
      await this.startReturnIn(tx, actor, companyId, input);
    });
    return this.parcelResult(actor, input.parcelId);
  }
  // Shared transactional use case for approved merchant cancellation requests.
  async startReturnIn(
    tx: ParcelTransaction,
    actor: TokenPayload,
    companyId: string,
    input: ReturnInputDto,
  ) {
    const parcel = await this.find(tx, input.parcelId, companyId);
    assertRevision(parcel.revision, input.revision);
    if (input.reason === 'OTHER' && !input.note?.trim())
      throw new BadRequestException('Other return reason requires a note');
    await this.change(
      tx,
      actor,
      parcel,
      'RETURN_IN_PROGRESS',
      input.note ?? input.reason,
      true,
      undefined,
      input.reason === 'MERCHANT_REQUESTED',
    );
    await tx.orm.public.ParcelReturn.create({
      companyId,
      shipmentId: parcel.id,
      reason: input.reason,
      note: input.note ?? null,
      status: 'RETURN_IN_PROGRESS',
      initiatedBy: actor.sub,
    });
  }
  async returnTransition(
    actor: TokenPayload,
    id: string,
    input: TransitionDto,
  ) {
    const parcelId = await this.store.write(
      actor,
      'advanceReturns',
      'inflight',
      async (tx, companyId) => {
        if (
          !['RETURNED_TO_WAREHOUSE', 'RETURNED_TO_MERCHANT'].includes(
            input.status,
          )
        )
          throw new BadRequestException('Invalid return stage');
        const record = await tx.orm.public.ParcelReturn.where({
          companyId,
          id,
        }).first();
        if (!record) throw new NotFoundException('Return not found');
        const parcel = await this.find(tx, record.shipmentId, companyId);
        assertRevision(parcel.revision, input.revision);
        await this.change(tx, actor, parcel, input.status, input.note, true);
        await tx.orm.public.ParcelReturn.where({ companyId, id }).update({
          status: input.status,
          ...(input.status === 'RETURNED_TO_WAREHOUSE'
            ? { warehouseAt: now() }
            : { merchantAt: now() }),
        });
        return parcel.id;
      },
    );
    return this.parcelResult(actor, parcelId);
  }
}
export function collectionWire(
  row: {
    currency: string;
    remittance?: {
      createdAt: unknown;
      actorId: string;
      method: string;
      reference: string | null;
      notes?: string | null;
    } | null;
  } & Record<string, unknown>,
): Record<string, unknown> {
  const { remittance, ...rest } = row;
  return {
    ...wire(rest),
    remittedAt: remittance?.createdAt ?? null,
    remittedBy: remittance?.actorId ?? null,
    remittanceMethod: remittance?.method ?? null,
    remittanceReference: remittance?.reference ?? null,
    remittanceNotes: remittance?.notes ?? null,
  };
}

import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Temporal } from 'temporal-polyfill';
import { or } from '@prisma/orm-postgres/orm-client';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockedFleetWrite } from '../vehicles/vehicles.repository.js';
import type { ListWarehousesDto } from './dto/list-warehouses.dto.js';
import {
  changedFields,
  editable,
  nameKey,
  EDITABLE_FIELDS,
  type WarehouseEditable,
} from './warehouse-rules.js';
import type {
  BlockingPickup,
  WarehouseReceipt,
  WarehouseRow,
} from './warehouses.types.js';

type WarehouseWriteInput = Pick<WarehouseEditable, 'name' | 'address'> &
  Partial<WarehouseEditable>;

type Transaction = Parameters<
  Parameters<PrismaService['db']['transaction']>[0]
>[0];

// Pickups in these states still expect to use their warehouse.
const OPEN_PICKUP_STATES = ['REQUESTED', 'PROPOSED', 'CONFIRMED'];
// OD-202: the refusal lists at most this many blocking pickups, and says how many there are.
const BLOCKING_PICKUPS_SHOWN = 20;
const RECEIPTS_SHOWN = 10;
const STORED_FIELDS = [
  'id',
  'name',
  'address',
  'archivedAt',
  'phone',
  'contactName',
  'openingHours',
  'instructions',
  'latitude',
  'longitude',
] as const;

/**
 * Returns whether an active warehouse of the company can be linked, holding a
 * share lock until commit so a concurrent archive waits for this link (and then
 * sees it as an open pickup) instead of archiving underneath it.
 */
export async function lockLinkableWarehouse(
  prisma: PrismaService,
  tx: Transaction,
  id: string,
  companyId: string,
): Promise<boolean> {
  await tx.execute(
    prisma.db.raw
      .sql`SELECT "id" FROM "warehouses" WHERE "id"=${id} AND "companyId"=${companyId} FOR SHARE`
      .affectedCount()
      .build(),
  );
  const warehouse = await tx.orm.public.Warehouse.where({ id, companyId })
    .where((w) => w.archivedAt.isNull())
    .select('id')
    .first();
  return !!warehouse;
}

@Injectable()
export class WarehousesRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async findPage(
    companyId: string,
    query: ListWarehousesDto,
  ): Promise<WarehouseRow[]> {
    const scoped = this.prisma.Warehouse.where({ companyId }).where((w) =>
      query.status === 'ARCHIVED' ? w.archivedAt.isNotNull() : w.archivedAt.isNull(),
    );
    const pattern = `%${(query.search ?? '').replace(/[\\%_]/g, '\\$&')}%`;
    const filtered = query.search
      ? scoped.where((w) => or(w.name.ilike(pattern), w.address.ilike(pattern)))
      : scoped;
    const rows = await filtered
      .select(...STORED_FIELDS)
      .orderBy([(w) => w.name.asc(), (w) => w.id.asc()])
      .offset((query.page - 1) * query.pageSize)
      .limit(query.pageSize + 1)
      .all();
    // The extra row only proves a next page exists; the service drops it.
    const counts = await this.counts(
      companyId,
      rows.slice(0, query.pageSize).map((row) => row.id),
    );
    return rows.map((row) => ({
      ...row,
      heldParcels: counts.get(row.id)?.heldParcels ?? 0,
      openPickups: counts.get(row.id)?.openPickups ?? 0,
    }));
  }

  async findOne(companyId: string, id: string): Promise<WarehouseRow | null> {
    const row = await this.prisma.Warehouse.where({ companyId, id })
      .select(...STORED_FIELDS)
      .first();
    if (!row) return null;
    const counts = await this.counts(companyId, [id]);
    return {
      ...row,
      heldParcels: counts.get(id)?.heldParcels ?? 0,
      openPickups: counts.get(id)?.openPickups ?? 0,
    };
  }

  /**
   * OD-203: parcels held and open pickups per warehouse, scoped to the company on
   * every table. Pickups use the same states as the archive rule.
   */
  private async counts(companyId: string, ids: string[]) {
    const result = new Map<string, { heldParcels: number; openPickups: number }>();
    if (ids.length === 0) return result;
    const raw = this.prisma.db.raw;
    const rows = await this.prisma.db.runtime().query(
      raw.sql`
        SELECT w."id" AS "id",
          (SELECT count(*)::int FROM shipments s
            WHERE s."companyId"=${companyId} AND s."warehouseId"=w."id"
              AND s.status::text='AT_WAREHOUSE') AS "held",
          (SELECT count(*)::int FROM pickup_requests p
            WHERE p."companyId"=${companyId} AND p."warehouseId"=w."id"
              AND p.status=ANY(string_to_array(${OPEN_PICKUP_STATES.join(',')},','))) AS "open"
        FROM warehouses w
        WHERE w."companyId"=${companyId}
          AND w."id"=ANY(string_to_array(${ids.join(',')},','))
      `
        .returnsRow({ id: 'pg/text@1', held: 'pg/int4@1', open: 'pg/int4@1' })
        .build(),
    );
    for (const row of rows)
      result.set(row.id, { heldParcels: row.held, openPickups: row.open });
    return result;
  }

  /** Newest parcel receipts into one warehouse of the company; empty for any other id. */
  async findReceipts(
    companyId: string,
    id: string,
  ): Promise<WarehouseReceipt[]> {
    const raw = this.prisma.db.raw;
    const rows = await this.prisma.db.runtime().query(
      raw.sql`
        SELECT h."shipmentId" AS "parcelId",
          COALESCE(s."trackingNumber",'') AS "trackingNumber",
          h."toStatus" AS "kind",
          to_char(h."occurredAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "receivedAt"
        FROM shipment_history h
        JOIN shipments s ON s."id"=h."shipmentId"
        WHERE s."companyId"=${companyId} AND s."warehouseId"=${id}
          AND h."event"='STATUS_CHANGED'
          AND h."toStatus" IN ('AT_WAREHOUSE','RETURNED_TO_WAREHOUSE')
        ORDER BY h."occurredAt" DESC, h."id" DESC
        LIMIT ${RECEIPTS_SHOWN}
      `
        .returnsRow({
          parcelId: 'pg/text@1',
          trackingNumber: 'pg/text@1',
          kind: 'pg/text@1',
          receivedAt: 'pg/text@1',
        })
        .build(),
    );
    return rows.map((row) => ({
      parcelId: row.parcelId,
      trackingNumber: row.trackingNumber || null,
      kind:
        row.kind === 'RETURNED_TO_WAREHOUSE'
          ? 'RETURNED_TO_WAREHOUSE'
          : 'AT_WAREHOUSE',
      receivedAt: row.receivedAt,
    }));
  }

  async create(actor: TokenPayload, input: WarehouseWriteInput): Promise<string> {
    return lockedFleetWrite(this.prisma, actor, 'warehouse.edit', async (tx, companyId) => {
      const data = editable(input);
      const key = nameKey(data.name);
      await this.assertNameFree(tx, companyId, key);
      const created = await tx.orm.public.Warehouse.create({
        companyId,
        ...data,
        nameKey: key,
      });
      await this.audit(tx, companyId, created.id, actor.sub, 'WAREHOUSE_CREATED', {
        fields: EDITABLE_FIELDS.filter((field) => data[field] !== null),
      });
      return created.id;
    });
  }

  async update(
    actor: TokenPayload,
    id: string,
    input: WarehouseWriteInput,
  ): Promise<void> {
    await lockedFleetWrite(this.prisma, actor, 'warehouse.edit', async (tx, companyId) => {
      const warehouse = await this.lockWarehouse(tx, id, companyId);
      if (warehouse.archivedAt)
        throw new ConflictException('Restore the warehouse before editing it');
      const before = editable(warehouse);
      const after = editable(input);
      const fields = changedFields(before, after);
      if (fields.length === 0) return;
      // OD-201: only a real rename is checked, so a pre-existing duplicate stays editable.
      const renamed = nameKey(before.name) !== nameKey(after.name);
      if (renamed) await this.assertNameFree(tx, companyId, nameKey(after.name), id);
      await tx.orm.public.Warehouse.where({ id, companyId }).update({
        ...after,
        ...(renamed ? { nameKey: nameKey(after.name) } : {}),
      });
      await this.audit(tx, companyId, id, actor.sub, 'WAREHOUSE_UPDATED', { fields });
    });
  }

  async setArchived(
    actor: TokenPayload,
    id: string,
    archived: boolean,
  ): Promise<void> {
    await lockedFleetWrite(this.prisma, actor, 'warehouse.edit', async (tx, companyId) => {
      const warehouse = await this.lockWarehouse(tx, id, companyId);
      if (archived === !!warehouse.archivedAt) return;
      if (archived) await this.assertNoOpenPickups(tx, companyId, id);
      await tx.orm.public.Warehouse.where({ id, companyId }).update({
        archivedAt: archived ? Temporal.Now.instant() : null,
      });
      await this.audit(
        tx,
        companyId,
        id,
        actor.sub,
        archived ? 'WAREHOUSE_ARCHIVED' : 'WAREHOUSE_RESTORED',
      );
    });
  }

  // OD-201: runs under the company lock of lockedFleetWrite, so two admins cannot both
  // pass it. Archived warehouses count (their name stays reserved), and so do older rows
  // that have no name key yet. The unique index on (companyId, nameKey) is the backstop.
  private async assertNameFree(
    tx: Transaction,
    companyId: string,
    key: string,
    exceptId?: string,
  ) {
    const existing = await tx.orm.public.Warehouse.where({ companyId })
      .select('id', 'name')
      .all();
    if (existing.some((row) => row.id !== exceptId && nameKey(row.name) === key))
      throw new ConflictException({
        message: 'A warehouse with this name already exists',
        code: 'WAREHOUSE_NAME_TAKEN',
      });
  }

  // OD-202: the refusal names the pickups that block the archive so the admin can act on them.
  private async assertNoOpenPickups(
    tx: Transaction,
    companyId: string,
    id: string,
  ) {
    const open = await tx.orm.public.PickupRequest.where({ companyId, warehouseId: id })
      .where((p) => p.status.in(OPEN_PICKUP_STATES))
      .select('id', 'status', 'merchantId')
      .orderBy([(p) => p.createdAt.asc(), (p) => p.id.asc()])
      .all();
    if (open.length === 0) return;
    const shown = open.slice(0, BLOCKING_PICKUPS_SHOWN);
    const merchants = await tx.orm.public.Merchant.where({ companyId })
      .where((m) => m.id.in(shown.map((pickup) => pickup.merchantId)))
      .select('id', 'name')
      .all();
    const names = new Map(merchants.map((merchant) => [merchant.id, merchant.name]));
    const pickups: BlockingPickup[] = shown.map((pickup) => ({
      id: pickup.id,
      status: pickup.status,
      merchantName: names.get(pickup.merchantId) ?? '',
    }));
    throw new ConflictException({
      message: 'Warehouse has open pickup requests',
      code: 'WAREHOUSE_OPEN_PICKUPS',
      details: { pickups, total: open.length },
    });
  }

  // OD-203: written in the same transaction as the change it records.
  private async audit(
    tx: Transaction,
    companyId: string,
    warehouseId: string,
    actorId: string,
    action: string,
    details: Record<string, string[]> = {},
  ) {
    await tx.orm.public.WarehouseEvent.create({
      companyId,
      warehouseId,
      actorId,
      action,
      details,
    });
  }

  private async lockWarehouse(tx: Transaction, id: string, companyId: string) {
    await tx.execute(
      this.prisma.db.raw
        .sql`SELECT "id" FROM "warehouses" WHERE "id"=${id} AND "companyId"=${companyId} FOR UPDATE`
        .affectedCount()
        .build(),
    );
    const warehouse = await tx.orm.public.Warehouse.where({ id, companyId })
      .select(...STORED_FIELDS)
      .first();
    if (!warehouse) throw new NotFoundException('Warehouse not found');
    return warehouse;
  }
}

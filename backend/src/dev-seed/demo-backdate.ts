import pg from 'pg';

/**
 * DEV ONLY. Moves each demo batch (its parcels and every row recorded for them)
 * by one shared offset, so relative order is preserved. It runs
 * after the domain services have done all writes; it never changes status,
 * money or ownership, only timestamps of the DEMO-Company rows named here.
 *
 * Parameters in each `match`: $1 company id, $2 batch shipment ids, $3 batch pickup ids.
 */
export const BACKDATED_TABLES: readonly { table: string; match: string }[] = [
  { table: 'shipments', match: `"companyId"::text = $1 AND id::text = ANY($2::text[])` },
  { table: 'shipment_history', match: `"shipmentId"::text = ANY($2::text[])` },
  { table: 'proof_of_delivery', match: `"shipmentId"::text = ANY($2::text[])` },
  { table: 'parcel_attempts', match: `"companyId"::text = $1 AND "shipmentId"::text = ANY($2::text[])` },
  { table: 'parcel_returns', match: `"companyId"::text = $1 AND "shipmentId"::text = ANY($2::text[])` },
  { table: 'cod_collections', match: `"companyId"::text = $1 AND "shipmentId"::text = ANY($2::text[])` },
  {
    table: 'cash_remittances',
    match: `"companyId"::text = $1 AND "collectionId"::text IN (SELECT id::text FROM cod_collections WHERE "companyId"::text = $1 AND "shipmentId"::text = ANY($2::text[]))`,
  },
  { table: 'merchant_ledger_entries', match: `"companyId"::text = $1 AND "shipmentId"::text = ANY($2::text[])` },
  { table: 'pickup_requests', match: `"companyId"::text = $1 AND id::text = ANY($3::text[])` },
  { table: 'pickup_parcels', match: `"companyId"::text = $1 AND "pickupId"::text = ANY($3::text[])` },
  { table: 'merchant_access_events', match: `"companyId"::text = $1 AND details->>'pickupId' = ANY($3::text[])` },
  {
    // Idempotency records of parcel/pickup creation, collections and remittances.
    table: 'monetary_requests',
    match: `"companyId"::text = $1 AND "resultId" IN (
      SELECT unnest($2::text[]) UNION SELECT unnest($3::text[])
      UNION SELECT id::text FROM cod_collections WHERE "companyId"::text = $1 AND "shipmentId"::text = ANY($2::text[])
      UNION SELECT r.id::text FROM cash_remittances r JOIN cod_collections c ON c.id = r."collectionId"
        WHERE c."companyId"::text = $1 AND c."shipmentId"::text = ANY($2::text[]))`,
  },
];

export type BackdateBatch = {
  key: string;
  daysAgo: number;
  hoursEarlier: number;
  shipmentIds: readonly string[];
  pickupIds: readonly string[];
};

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const quote = (name: string) => {
  if (!IDENTIFIER.test(name)) throw new Error('Unexpected identifier');
  return `"${name}"`;
};

/**
 * Tenant setup rows moved together to `reference - SETUP_DAYS_AGO`. Open (unaccepted)
 * invitations are left as issued so their validity window stays truthful, and pickup
 * audit events move with their parcel batch instead. $1 is the company id.
 */
export const SETUP_DAYS_AGO = 16;
export const SETUP_TABLES: readonly { table: string; match: string }[] = [
  { table: 'companies', match: `id::text = $1` },
  { table: 'users', match: `"companyId"::text = $1` },
  { table: 'company_memberships', match: `"companyId"::text = $1` },
  { table: 'company_admin_invitations', match: `"companyId"::text = $1 AND ("acceptedAt" IS NOT NULL OR "revokedAt" IS NOT NULL)` },
  { table: 'staff_invitations', match: `"companyId"::text = $1 AND ("acceptedAt" IS NOT NULL OR "revokedAt" IS NOT NULL)` },
  { table: 'company_headquarters', match: `"companyId"::text = $1` },
  { table: 'warehouses', match: `"companyId"::text = $1` },
  { table: 'workers', match: `"companyId"::text = $1` },
  { table: 'vehicles', match: `"companyId"::text = $1` },
  { table: 'delivery_zones', match: `"companyId"::text = $1` },
  { table: 'merchant_plans', match: `"companyId"::text = $1` },
  { table: 'merchants', match: `"companyId"::text = $1` },
  { table: 'merchant_memberships', match: `"companyId"::text = $1` },
  { table: 'merchant_invitations', match: `"companyId"::text = $1 AND ("acceptedAt" IS NOT NULL OR "revokedAt" IS NOT NULL)` },
  { table: 'merchant_access_events', match: `"companyId"::text = $1 AND details->>'pickupId' IS NULL` },
];

/**
 * The fixed time reference: when the company was really created, from its
 * COMPANY_CREATED audit event. Audit history itself is never rewritten.
 */
const REFERENCE = `(SELECT min("createdAt") FROM company_access_events
  WHERE "companyId"::text = $1 AND action = 'COMPANY_CREATED')`;

/** Day 0 stays on the reference's calendar day; older batches step back whole days and hours. */
export function batchAnchorSql(days: string, hours: string) {
  return `(CASE WHEN ${days}::int = 0
    THEN greatest(date_trunc('day', ${REFERENCE}), ${REFERENCE} - make_interval(mins => ${hours}::int * 10))
    ELSE ${REFERENCE} - make_interval(days => ${days}::int, hours => ${hours}::int) END)`;
}

async function timestampColumns(client: pg.Client) {
  const rows = (
    await client.query<{ table: string; column: string }>(
      `SELECT table_name AS table, column_name AS column FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ANY($1::text[])
          AND data_type IN ('timestamp with time zone', 'timestamp without time zone')
        ORDER BY table_name, ordinal_position`,
      [[...SETUP_TABLES, ...BACKDATED_TABLES].map((t) => t.table)],
    )
  ).rows;
  const columns = new Map<string, string[]>();
  for (const row of rows)
    columns.set(row.table, [...(columns.get(row.table) ?? []), row.column]);
  return columns;
}

function shiftStatements(
  tables: readonly { table: string; match: string }[],
  columns: ReadonlyMap<string, readonly string[]>,
) {
  return tables.flatMap(({ table, match }) => {
    const names = columns.get(table) ?? [];
    if (names.length === 0) return [];
    const set = names
      .map((name) => `${quote(name)} = ${quote(name)} + (SELECT delta FROM offset_value)`)
      .join(', ');
    return [`${quote(`u_${table}`)} AS (UPDATE ${quote(table)} SET ${set} WHERE (${match}) AND EXISTS (SELECT 1 FROM offset_value) RETURNING 1)`];
  });
}

/**
 * DEV ONLY, one transaction. Moves the tenant setup to `reference - 16 days`, then
 * anchors every parcel batch inside the last 14 days (day 0 = the reference's day).
 * Anything already on its anchor is left alone, so reruns are no-ops. Each move is
 * a single statement whose CTEs share one snapshot, so the offset is computed once.
 */
export async function backdateDemoBatches(
  connectionString: string,
  companyId: string,
  batches: readonly BackdateBatch[],
  verifyDatabase: (client: pg.Client) => Promise<void>,
): Promise<number> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await verifyDatabase(client);
    await client.query('BEGIN');
    const columns = await timestampColumns(client);
    const [reference] = (
      await client.query<{ known: boolean }>(`SELECT ${REFERENCE} IS NOT NULL AS known`, [companyId])
    ).rows;
    if (!reference?.known) throw new Error('Demo company has no creation audit event');
    const setupAnchor = `(${REFERENCE} - make_interval(days => $2::int))`;
    await client.query(
      `WITH offset_value AS (
         SELECT ${setupAnchor} - "createdAt" AS delta FROM companies
          WHERE id::text = $1 AND "createdAt" <> ${setupAnchor}
       ), ${shiftStatements(SETUP_TABLES, columns).join(',\n')}
       SELECT 1`,
      [companyId, SETUP_DAYS_AGO],
    );
    let moved = 0;
    for (const batch of batches) {
      if (batch.shipmentIds.length === 0) continue;
      const [state] = (
        await client.query<{ pending: boolean | null }>(
          `SELECT min("createdAt") <> ${batchAnchorSql('$3', '$4')} AS pending
             FROM shipments WHERE "companyId"::text = $1 AND id::text = ANY($2::text[])`,
          [companyId, [...batch.shipmentIds], batch.daysAgo, batch.hoursEarlier],
        )
      ).rows;
      if (!state?.pending) continue;
      await client.query(
        `WITH offset_value AS (
           SELECT ${batchAnchorSql('$4', '$5')} - min("createdAt") AS delta
             FROM shipments WHERE "companyId"::text = $1 AND id::text = ANY($2::text[])
         ), ${shiftStatements(BACKDATED_TABLES, columns).join(',\n')}
         SELECT 1`,
        [companyId, [...batch.shipmentIds], [...batch.pickupIds], batch.daysAgo, batch.hoursEarlier],
      );
      moved++;
    }
    await client.query('COMMIT');
    return moved;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

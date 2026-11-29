import pg from 'pg';

/**
 * DEV ONLY. Moves each demo batch (its parcels and every row recorded for them)
 * back in time by one shared offset, so relative order is preserved. It runs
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

async function timestampColumns(client: pg.Client) {
  const rows = (
    await client.query<{ table: string; column: string }>(
      `SELECT table_name AS table, column_name AS column FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ANY($1::text[])
          AND data_type IN ('timestamp with time zone', 'timestamp without time zone')
        ORDER BY table_name, ordinal_position`,
      [BACKDATED_TABLES.map((t) => t.table)],
    )
  ).rows;
  const columns = new Map<string, string[]>();
  for (const row of rows)
    columns.set(row.table, [...(columns.get(row.table) ?? []), row.column]);
  return columns;
}

/**
 * Anchors every batch at `company.createdAt - daysAgo - hoursEarlier`. A batch whose
 * earliest parcel already sits on its anchor is left alone, so reruns are no-ops.
 * All batches move in one transaction.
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
    let moved = 0;
    for (const batch of batches) {
      if (batch.shipmentIds.length === 0) continue;
      const args = [companyId, [...batch.shipmentIds], [...batch.pickupIds]];
      const anchor = (days: string, hours: string) =>
        `(SELECT "createdAt" FROM companies WHERE id::text = $1)
          - make_interval(days => ${days}::int, hours => ${hours}::int)`;
      const [state] = (
        await client.query<{ pending: boolean | null }>(
          `SELECT min("createdAt") <> (${anchor('$3', '$4')}) AS pending
             FROM shipments WHERE "companyId"::text = $1 AND id::text = ANY($2::text[])`,
          [companyId, args[1], batch.daysAgo, batch.hoursEarlier],
        )
      ).rows;
      if (!state?.pending) continue;
      const anchorSql = anchor('$4', '$5');
      // One statement: every CTE reads the same snapshot, so the offset is computed once.
      const updates = BACKDATED_TABLES.flatMap(({ table, match }) => {
        const names = columns.get(table) ?? [];
        if (names.length === 0) return [];
        const set = names
          .map((name) => `${quote(name)} = ${quote(name)} + (SELECT delta FROM offset_value)`)
          .join(', ');
        return [`${quote(`u_${table}`)} AS (UPDATE ${quote(table)} SET ${set} WHERE ${match} RETURNING 1)`];
      });
      await client.query(
        `WITH offset_value AS (
           SELECT (${anchorSql}) - min("createdAt") AS delta
             FROM shipments WHERE "companyId"::text = $1 AND id::text = ANY($2::text[])
         ), ${updates.join(',\n')}
         SELECT 1`,
        [...args, batch.daysAgo, batch.hoursEarlier],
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

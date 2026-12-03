import type { PrismaService } from '../src/modules/prisma/prisma.service.js';

/**
 * Test fixtures only: platform identity rows are not company-scoped, so suites on the
 * owned disposable cluster clear the whole tables between tests. The ORM rejects an
 * unfiltered deleteAll() by type, so the intended full-table delete is spelled out.
 * Same tables and order as the per-suite cleanups this replaces.
 */
export async function deleteAllPlatformIdentityRows(prisma: PrismaService) {
  const runtime = prisma.db.runtime();
  const raw = prisma.db.raw;
  await runtime.execute(raw.sql`DELETE FROM "platform_access_events"`.affectedCount().build());
  await runtime.execute(raw.sql`DELETE FROM "platform_invitations"`.affectedCount().build());
  await runtime.execute(raw.sql`DELETE FROM "platform_staff"`.affectedCount().build());
  await runtime.execute(raw.sql`DELETE FROM "platform_admin_grants"`.affectedCount().build());
}

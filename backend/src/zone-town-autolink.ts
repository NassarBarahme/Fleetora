import 'temporal-polyfill/full/global';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './modules/prisma/prisma.module.js';
import { PrismaService } from './modules/prisma/prisma.service.js';
import { linkZoneTowns } from './modules/merchant-pricing/zone-town-autolink.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env.local', '.env'] }),
    PrismaModule,
  ],
})
class ZoneTownAutoLinkModule {}

/**
 * OD-105 one-time, idempotent data step: `npm run data:link-zone-towns`.
 * Links each zone to the listed town its city exactly names; prints linked and unmatched zones.
 */
async function run() {
  const app = await NestFactory.createApplicationContext(ZoneTownAutoLinkModule, {
    logger: false,
    abortOnError: false,
  });
  try {
    const result = await linkZoneTowns(app.get(PrismaService));
    const out = (line: string) => process.stdout.write(`${line}\n`);
    out(`Zone towns: ${result.companies} companies, ${result.linked.length} zones linked, ${result.unmatched.length} unmatched.`);
    for (const row of result.linked)
      out(`LINKED company=${row.companyId} zone=${row.zoneId} "${row.zoneName}" town=${row.localityId}`);
    for (const row of result.unmatched)
      out(`UNMATCHED company=${row.companyId} zone=${row.zoneId} "${row.name}" city="${row.city}" reason=${row.reason}`);
  } finally {
    await app.get(PrismaService).db.close();
    await app.close();
  }
}

run().catch(() => {
  // Never print connection details or infrastructure errors.
  process.stderr.write('Zone town linking failed. Check the database connection and migrations.\n');
  process.exitCode = 1;
});

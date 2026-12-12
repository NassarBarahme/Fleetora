import 'temporal-polyfill/full/global';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './modules/prisma/prisma.module.js';
import { PrismaService } from './modules/prisma/prisma.service.js';
import { FilesModule } from './modules/files/files.module.js';
import { IncidentsModule } from './modules/incidents/incidents.module.js';
import { IncidentsService } from './modules/incidents/incidents.service.js';

/**
 * OD-248 retention: `npm run incidents:purge`. Deletes the photos of incident reports older than INCIDENT_RETENTION_DAYS (default 365; empty or 0 keeps them) and keeps the text with a PHOTOS_PURGED entry.
 * Idempotent; run it once a day. Prints counts only, never names, tracking
 * numbers, paths or keys.
 */
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env.local', '.env'] }), PrismaModule, FilesModule, IncidentsModule],
})
class PurgeModule {}

async function run() {
  const app = await NestFactory.createApplicationContext(PurgeModule, { logger: false, abortOnError: false });
  try {
    const result = await app.get(IncidentsService).purge();
    process.stdout.write(`Incident retention: ${result.photos} photo(s) of ${result.reports} report(s) purged.\n`);
  } finally {
    await app.get(PrismaService).db.close();
    await app.close();
  }
}
run().catch(() => {
  process.stderr.write('Incident retention failed. Check the database and INCIDENT_RETENTION_DAYS.\n');
  process.exitCode = 1;
});

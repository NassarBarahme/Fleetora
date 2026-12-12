import 'temporal-polyfill/full/global';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './modules/prisma/prisma.module.js';
import { PrismaService } from './modules/prisma/prisma.service.js';
import { DriverInboxModule } from './modules/driver-inbox/driver-inbox.module.js';
import { DriverInboxService } from './modules/driver-inbox/driver-inbox.service.js';

/**
 * OD-248 retention: `npm run notifications:purge`. Deletes driver notifications older than DRIVER_NOTIFICATION_RETENTION_DAYS (default 30; empty or 0 keeps them).
 * Idempotent; run it once a day. Prints counts only, never names, tracking
 * numbers, paths or keys.
 */
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env.local', '.env'] }), PrismaModule, DriverInboxModule],
})
class PurgeModule {}

async function run() {
  const app = await NestFactory.createApplicationContext(PurgeModule, { logger: false, abortOnError: false });
  try {
    const removed = await app.get(DriverInboxService).purge();
    process.stdout.write(`Notification retention: ${removed} notification(s) purged.\n`);
  } finally {
    await app.get(PrismaService).db.close();
    await app.close();
  }
}
run().catch(() => {
  process.stderr.write('Notification retention failed. Check the database and DRIVER_NOTIFICATION_RETENTION_DAYS.\n');
  process.exitCode = 1;
});

import 'temporal-polyfill/full/global';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './modules/prisma/prisma.module.js';
import { PrismaService } from './modules/prisma/prisma.service.js';
import { ProofsModule } from './modules/proofs/proofs.module.js';
import { ProofsService } from './modules/proofs/proofs.service.js';

/**
 * OD-235 retention: `npm run pod:purge`. Idempotent; run it once a day (cron,
 * a scheduled container or a task scheduler). Prints counts only, never names,
 * tracking numbers, paths or keys.
 */
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env.local', '.env'] }), PrismaModule, ProofsModule],
})
class PurgeModule {}

async function run() {
  const app = await NestFactory.createApplicationContext(PurgeModule, { logger: false, abortOnError: false });
  try {
    const result = await app.get(ProofsService).purge();
    process.stdout.write(`Proof retention: ${result.photos} photo(s) and ${result.proofs} proof(s) purged.\n`);
  } finally {
    await app.get(PrismaService).db.close();
    await app.close();
  }
}
run().catch(() => {
  process.stderr.write('Proof retention failed. Check the database and the DRIVER_POD_* settings.\n');
  process.exitCode = 1;
});

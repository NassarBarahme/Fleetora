import 'temporal-polyfill/full/global';
import 'reflect-metadata';
import { HttpException } from '@nestjs/common';
import { config } from 'dotenv';
import {
  assertConnectedDevDatabase,
  assertLocalDockerDatabase,
  parseDevSeedArgs,
} from './dev-seed/dev-seed-guard.js';

/**
 * DEV ONLY: `npm run dev:seed -- --as <super-admin-email> [--password <pw>]`.
 * Creates DEMO-Company on the local Docker database through the domain services.
 */
async function run() {
  // Same files ConfigModule reads, loaded first so the guard sees the real target.
  config({ path: ['.env.local', '.env'], quiet: true });
  assertLocalDockerDatabase(process.env);
  const options = parseDevSeedArgs(process.argv.slice(2), process.env);
  const { createDevSeedContext } = await import('./dev-seed/dev-seed.module.js');
  const { DemoSeeder } = await import('./dev-seed/demo-seeder.js');
  const { PrismaService } = await import('./modules/prisma/prisma.service.js');
  const app = await createDevSeedContext();
  try {
    const summary = await new DemoSeeder(app, {
      verifyDatabase: async (client) => {
        assertLocalDockerDatabase(process.env);
        const row = (await client.query<{ name: string }>('SELECT current_database() AS name')).rows[0];
        assertConnectedDevDatabase(row?.name);
      },
      log: (line) => process.stdout.write(`${line}\n`),
    }).run(options);
    process.stdout.write(
      `DEMO-Company seeded: ${summary.staff} staff, ${summary.drivers} drivers, ${summary.vehicles} vehicles, ` +
        `${summary.merchants} merchants, ${summary.parcels} parcels, ${summary.pickups} pickups, ` +
        `${summary.collections} COD collections.\n`,
    );
  } finally {
    await app.get(PrismaService).db.close();
    await app.close();
  }
}

run().catch((error: unknown) => {
  // Domain and guard messages are safe to show; never print connection details or credentials.
  const safe =
    error instanceof HttpException ||
    (error instanceof Error &&
      /^(Refusing to seed|Usage: dev:seed|The demo password|--as must|Demo |DEMO-Company|A company named)/.test(error.message));
  process.stderr.write(
    safe && error instanceof Error
      ? `Dev seed failed: ${error.message}\n`
      : 'Dev seed failed. Check that the Docker stack is up and migrations have run.\n',
  );
  process.exitCode = 1;
});

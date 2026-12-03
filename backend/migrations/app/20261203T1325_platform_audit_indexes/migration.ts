#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/49d726648bc3f0a53363fa7ccd731f4752f0a5af95a68e60b53f38672efd1d85/contract';
import startContract from '../../snapshots/49d726648bc3f0a53363fa7ccd731f4752f0a5af95a68e60b53f38672efd1d85/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/652219ee322b481ccc47fbb4a05bf0bd2a418a0f4a6272478fad7ea7f1713352/contract';
import endContract from '../../snapshots/652219ee322b481ccc47fbb4a05bf0bd2a418a0f4a6272478fad7ea7f1713352/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

// BR-053/OD-80: additive only. Date indexes so the platform audit log can read every company and plan event newest first.
export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createIndex({
        schema: 'public',
        table: 'company_access_events',
        index: 'company_access_events_createdAt_idx_9575dbd7',
        columns: ['createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'platform_plan_events',
        index: 'platform_plan_events_createdAt_idx_9575dbd7',
        columns: ['createdAt'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);

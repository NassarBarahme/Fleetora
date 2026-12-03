#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/2917fb95b19789cfbbf63c7caa3b824998156ef8a9a3b6e9a9091be6842fe227/contract';
import endContract from '../../snapshots/2917fb95b19789cfbbf63c7caa3b824998156ef8a9a3b6e9a9091be6842fe227/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/c1dc000324311b425442673c59626969bfd80485354ce51d1e7199cec82c76aa/contract';
import startContract from '../../snapshots/c1dc000324311b425442673c59626969bfd80485354ce51d1e7199cec82c76aa/contract.json' with { type: 'json' };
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

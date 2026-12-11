#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/10dca7c185dc943d1654f8a2a2db6333bf021e660c64d1014b1961b9726820bf/contract';
import endContract from '../../snapshots/10dca7c185dc943d1654f8a2a2db6333bf021e660c64d1014b1961b9726820bf/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/b041cdc0ed201cfaf3d10bf0ac89954b286fac03a64e224cdd7d5414f8cd064d/contract';
import startContract from '../../snapshots/b041cdc0ed201cfaf3d10bf0ac89954b286fac03a64e224cdd7d5414f8cd064d/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

// Driver API v1.1 (history, day summary): additive only. One index so a driver's own outcomes are read by time.
export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createIndex({
        schema: 'public',
        table: 'parcel_attempts',
        index: 'parcel_attempts_actor_history_7c575303',
        columns: ['companyId', 'actorId', 'createdAt'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);

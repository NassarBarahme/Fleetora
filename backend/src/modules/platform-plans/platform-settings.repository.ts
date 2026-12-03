import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { Temporal } from 'temporal-polyfill';
import { PrismaService } from '../prisma/prisma.service.js';
import { PlatformRepository } from '../platform/platform.repository.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { GRACE_DAYS_DEFAULT, PLATFORM_SETTINGS_ID } from './subscription-phase.js';

export type GraceSetting = { graceDays: number; revision: number };
/** OD-96/OD-80: audit action for a grace length change (platform audit log, Settings type). */
export const GRACE_DAYS_CHANGED = 'GRACE_DAYS_CHANGED';
const CONFLICT = 'Settings changed. Refresh before trying again';

/**
 * OD-95/OD-96: the platform-wide grace length, SUPER_ADMIN only (OD-55). Until it is
 * first saved the default applies with revision 0. A save locks the row (or inserts
 * it; a concurrent first save fails on the primary key) and is audited in the same
 * transaction.
 */
@Injectable()
export class PlatformSettingsRepository {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PlatformRepository) private readonly platform: PlatformRepository,
  ) {}

  async read(actor: TokenPayload): Promise<GraceSetting> {
    await this.platform.identity(actor);
    const row = await this.prisma.db.orm.public.PlatformSetting.where({ id: PLATFORM_SETTINGS_ID }).first();
    return row ? { graceDays: row.graceDays, revision: row.revision } : { graceDays: GRACE_DAYS_DEFAULT, revision: 0 };
  }

  async saveGraceDays(actor: TokenPayload, input: GraceSetting): Promise<GraceSetting> {
    try {
      return await this.prisma.db.transaction(async (tx) => {
        await this.platform.identity(actor, tx);
        await tx.execute(
          this.prisma.db.raw.sql`SELECT "id" FROM "platform_settings" WHERE "id"=${PLATFORM_SETTINGS_ID} FOR UPDATE`
            .affectedCount()
            .build(),
        );
        const orm = tx.orm.public;
        const current = await orm.PlatformSetting.where({ id: PLATFORM_SETTINGS_ID }).first();
        if ((current?.revision ?? 0) !== input.revision) throw new ConflictException(CONFLICT);
        const from = current?.graceDays ?? GRACE_DAYS_DEFAULT;
        const revision = input.revision + 1;
        const updatedAt = Temporal.Now.instant();
        if (current)
          await orm.PlatformSetting.where({ id: PLATFORM_SETTINGS_ID }).update({ graceDays: input.graceDays, revision, updatedAt });
        else
          await orm.PlatformSetting.create({ id: PLATFORM_SETTINGS_ID, graceDays: input.graceDays, revision, updatedAt });
        await orm.PlatformAccessEvent.create({
          actorId: actor.sub,
          subjectId: PLATFORM_SETTINGS_ID,
          action: GRACE_DAYS_CHANGED,
          details: { from, to: input.graceDays },
        });
        return { graceDays: input.graceDays, revision };
      });
    } catch (error: unknown) {
      if (error && typeof error === 'object' && 'sqlState' in error && error.sqlState === '23505')
        throw new ConflictException(CONFLICT);
      throw error;
    }
  }
}

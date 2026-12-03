import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { LocalityRow } from './locality-search.js';

@Injectable()
export class LocalitiesRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** The active platform reference list (OD-105); not company-owned data. */
  async active(): Promise<LocalityRow[]> {
    return this.prisma.db.orm.public.Locality.where({ active: true })
      .select(
        'id',
        'nameAr',
        'nameEn',
        'governorate',
        'region',
        'latitude',
        'longitude',
      )
      .orderBy((row) => row.id.asc())
      .all();
  }
}

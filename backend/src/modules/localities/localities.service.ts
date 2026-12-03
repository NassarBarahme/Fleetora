import { Inject, Injectable } from '@nestjs/common';
import type {
  LocalityMatchDto,
  LocalityNearestDto,
  LocalitySearchDto,
} from './localities.dto.js';
import { LocalitiesRepository } from './localities.repository.js';
import {
  localityByName,
  localityWire,
  nearestLocality,
  searchLocalities,
} from './locality-search.js';

@Injectable()
export class LocalitiesService {
  constructor(
    @Inject(LocalitiesRepository)
    private readonly localities: LocalitiesRepository,
  ) {}

  async search(query: LocalitySearchDto) {
    const rows = await this.localities.active();
    const selected = query.selected
      ? (rows.find((row) => row.id === query.selected) ?? null)
      : null;
    return {
      items: searchLocalities(rows, query.search ?? '').map(localityWire),
      selected: selected ? localityWire(selected) : null,
    };
  }
  async nearest(point: LocalityNearestDto) {
    const match = nearestLocality(await this.localities.active(), point);
    return match
      ? {
          locality: localityWire(match.row),
          distanceKm: Math.round(match.distanceKm * 100) / 100,
        }
      : { locality: null, distanceKm: null };
  }
  async match(query: LocalityMatchDto) {
    const row = localityByName(await this.localities.active(), query.name);
    return { locality: row ? localityWire(row) : null };
  }
}

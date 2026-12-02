import { ConflictException } from '@nestjs/common';
import { normalizeLookupSearch } from '../parcels/lookup-search.js';

/** OD-58: the single locked Legacy plan created by the catalogue migration. */
export const LEGACY_PLAN_KEY = 'LEGACY';
export const PLAN_NAME_MAX = 120;
export const PLAN_DESCRIPTION_MAX = 500;
/** Storage bound for an int4 limit; not a business limit. */
export const PLAN_LIMIT_MAX = 1_000_000_000;

export type PlanFields = {
  nameAr: string;
  nameEn: string;
  descriptionAr: string | null;
  descriptionEn: string | null;
  maxDrivers: number | null;
  maxStaffUsers: number | null;
  maxMerchants: number | null;
  maxParcelsPerMonth: number | null;
};
type PlanFieldsInput = Pick<PlanFields, 'nameAr' | 'nameEn'> &
  Partial<Omit<PlanFields, 'nameAr' | 'nameEn'>>;

/** OD-60: trimmed names, blank descriptions and missing limits stored as null. */
export function planFields(input: PlanFieldsInput): PlanFields {
  const optional = (value: string | null | undefined) =>
    value?.trim() ? value.trim() : null;
  return {
    nameAr: input.nameAr.trim(),
    nameEn: input.nameEn.trim(),
    descriptionAr: optional(input.descriptionAr),
    descriptionEn: optional(input.descriptionEn),
    maxDrivers: input.maxDrivers ?? null,
    maxStaffUsers: input.maxStaffUsers ?? null,
    maxMerchants: input.maxMerchants ?? null,
    maxParcelsPerMonth: input.maxParcelsPerMonth ?? null,
  };
}

/** UX-01: plan picker search on either name, with the shared Arabic folding. */
export function matchesPlanSearch(
  version: Pick<PlanFields, 'nameAr' | 'nameEn'>,
  search: string,
) {
  const query = normalizeLookupSearch(search);
  return (
    !query ||
    normalizeLookupSearch(version.nameAr).includes(query) ||
    normalizeLookupSearch(version.nameEn).includes(query)
  );
}

/** OD-58/OD-60: Legacy is locked, archived plans are read-only, stale revisions conflict. */
export function assertPlanWritable(
  plan: { systemKey: string | null; status: string; revision: number },
  revision: number,
) {
  if (plan.systemKey === LEGACY_PLAN_KEY)
    throw new ConflictException('Legacy plan is locked');
  if (plan.status !== 'ACTIVE')
    throw new ConflictException('Archived plans are read-only');
  if (plan.revision !== revision)
    throw new ConflictException('Plan changed; reload and try again');
}

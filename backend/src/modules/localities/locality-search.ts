/**
 * OD-105 platform locality reference list: search, nearest-town and name resolution.
 * Pure functions over the persisted rows (about 180), ported from the OD-25 client list.
 */
export interface LocalityRow {
  id: string;
  nameAr: string;
  nameEn: string;
  governorate: string;
  region: string;
  latitude: number;
  longitude: number;
}

export const GOVERNORATE_NAMES: Readonly<
  Record<string, { en: string; ar: string }>
> = Object.freeze({
  jerusalem: { en: 'Jerusalem', ar: 'القدس' },
  ramallah: { en: 'Ramallah & Al-Bireh', ar: 'رام الله والبيرة' },
  nablus: { en: 'Nablus', ar: 'نابلس' },
  jenin: { en: 'Jenin', ar: 'جنين' },
  tubas: { en: 'Tubas', ar: 'طوباس' },
  tulkarm: { en: 'Tulkarm', ar: 'طولكرم' },
  qalqilya: { en: 'Qalqilya', ar: 'قلقيلية' },
  salfit: { en: 'Salfit', ar: 'سلفيت' },
  jericho: { en: 'Jericho', ar: 'أريحا' },
  bethlehem: { en: 'Bethlehem', ar: 'بيت لحم' },
  hebron: { en: 'Hebron', ar: 'الخليل' },
  'north-gaza': { en: 'North Gaza', ar: 'شمال غزة' },
  gaza: { en: 'Gaza', ar: 'غزة' },
  'deir-al-balah': { en: 'Deir al-Balah', ar: 'دير البلح' },
  'khan-yunis': { en: 'Khan Yunis', ar: 'خان يونس' },
  rafah: { en: 'Rafah', ar: 'رفح' },
});

/** Default suggestions when nothing is typed: major cities first. */
const DEFAULTS = [
  'jerusalem',
  'ramallah',
  'nablus',
  'hebron',
  'gaza',
  'bethlehem',
  'jenin',
  'tulkarm',
  'qalqilya',
  'jericho',
];

const DIGITS = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

/** Search-only folding (UX-01): Arabic variants, diacritics, tatweel, digits, case. */
export function normalizeLocalityText(value: string): string {
  return value
    .replace(/[ً-ٰٟۖ-ۭ]/g, '')
    .replace(/ـ/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[٠-٩]/g, (digit) => String(DIGITS.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String(PERSIAN_DIGITS.indexOf(digit)))
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’`ʼ-]/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Arabic names are also indexed without the definite article "ال". */
function keysFor(row: LocalityRow): string[] {
  const ar = normalizeLocalityText(row.nameAr);
  const en = normalizeLocalityText(row.nameEn);
  const bareAr = ar
    .split(' ')
    .map((word) =>
      word.startsWith('ال') && word.length > 3 ? word.slice(2) : word,
    )
    .join(' ');
  const bareEn = en.replace(/^(al|an|ar|as|ash|at|ad|az|el) /, '');
  return [...new Set([ar, bareAr, en, bareEn])];
}

export function searchLocalities(
  rows: readonly LocalityRow[],
  query: string,
  limit = 20,
): LocalityRow[] {
  const text = normalizeLocalityText(query);
  if (!text)
    return DEFAULTS.flatMap((id) => rows.filter((row) => row.id === id)).slice(
      0,
      Math.min(limit, 10),
    );
  const ranked: { row: LocalityRow; rank: number }[] = [];
  for (const row of rows) {
    let rank = Infinity;
    for (const key of keysFor(row)) {
      if (key === text) rank = Math.min(rank, 0);
      else if (key.startsWith(text)) rank = Math.min(rank, 1);
      else if (key.split(' ').some((word) => word.startsWith(text)))
        rank = Math.min(rank, 2);
      else if (key.includes(text)) rank = Math.min(rank, 3);
    }
    if (rank !== Infinity) ranked.push({ row, rank });
  }
  return ranked
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        a.row.nameEn.length - b.row.nameEn.length ||
        a.row.nameEn.localeCompare(b.row.nameEn) ||
        a.row.id.localeCompare(b.row.id),
    )
    .slice(0, limit)
    .map((item) => item.row);
}

/** Straight-line (equirectangular) distance; accurate enough at Palestinian scale. */
export function distanceKm(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const rad = Math.PI / 180;
  const x =
    (b.longitude - a.longitude) *
    rad *
    Math.cos(((a.latitude + b.latitude) / 2) * rad);
  const y = (b.latitude - a.latitude) * rad;
  return Math.sqrt(x * x + y * y) * 6371;
}

/** Nearest listed locality within maxKm, otherwise null rather than a misleading label. */
export function nearestLocality(
  rows: readonly LocalityRow[],
  point: { latitude: number; longitude: number },
  maxKm = 25,
): { row: LocalityRow; distanceKm: number } | null {
  let best: { row: LocalityRow; distanceKm: number } | null = null;
  for (const row of rows) {
    const distance = distanceKm(point, row);
    if (!best || distance < best.distanceKm)
      best = { row, distanceKm: distance };
  }
  return best && best.distanceKm <= maxKm ? best : null;
}

/** Resolves a stored Arabic or English locality label to its listed locality. */
export function localityByName(
  rows: readonly LocalityRow[],
  name: string,
): LocalityRow | null {
  const text = normalizeLocalityText(name);
  if (!text) return null;
  return (
    rows.find(
      (row) =>
        normalizeLocalityText(row.nameEn) === text ||
        normalizeLocalityText(row.nameAr) === text,
    ) ?? null
  );
}

export function localityWire(row: LocalityRow) {
  const governorate = GOVERNORATE_NAMES[row.governorate];
  return {
    id: row.id,
    nameAr: row.nameAr,
    nameEn: row.nameEn,
    governorate: row.governorate,
    governorateAr: governorate?.ar ?? row.governorate,
    governorateEn: governorate?.en ?? row.governorate,
    region: row.region,
    latitude: row.latitude,
    longitude: row.longitude,
  };
}
export type LocalityWire = ReturnType<typeof localityWire>;

import { normalizeSearchText } from "@/lib/arabic-normalize";
import { GOVERNORATE_NAMES, PS_LOCALITIES, type Locality } from "./ps-localities.v1";

type Indexed = { locality: Locality; keys: string[] };

/** Arabic names are also indexed without the definite article "ال". */
function keysFor(locality: Locality): string[] {
  const ar = normalizeSearchText(locality.ar);
  const en = normalizeSearchText(locality.en);
  const bareAr = ar.split(" ").map(word => word.startsWith("ال") && word.length > 3 ? word.slice(2) : word).join(" ");
  const bareEn = en.replace(/^(al|an|ar|as|ash|at|ad|az|el) /, "");
  return [...new Set([ar, bareAr, en, bareEn])];
}

const INDEX: Indexed[] = PS_LOCALITIES.map(locality => ({ locality, keys: keysFor(locality) }));
// Default suggestions when nothing is typed: major cities first.
const DEFAULTS = ["jerusalem", "ramallah", "nablus", "hebron", "gaza", "bethlehem", "jenin", "tulkarm", "qalqilya", "jericho"];

export function searchLocalities(query: string, limit = 20): Locality[] {
  const text = normalizeSearchText(query);
  if (!text) return DEFAULTS.flatMap(id => PS_LOCALITIES.filter(item => item.id === id)).slice(0, Math.min(limit, 10));
  const ranked: { locality: Locality; rank: number }[] = [];
  for (const { locality, keys } of INDEX) {
    let rank = Infinity;
    for (const key of keys) {
      if (key === text) rank = Math.min(rank, 0);
      else if (key.startsWith(text)) rank = Math.min(rank, 1);
      else if (key.split(" ").some(word => word.startsWith(text))) rank = Math.min(rank, 2);
      else if (key.includes(text)) rank = Math.min(rank, 3);
    }
    if (rank !== Infinity) ranked.push({ locality, rank });
  }
  return ranked
    .sort((a, b) => a.rank - b.rank || a.locality.en.length - b.locality.en.length || a.locality.en.localeCompare(b.locality.en))
    .slice(0, limit)
    .map(item => item.locality);
}

/** Straight-line (equirectangular) distance; accurate enough at Palestinian scale. */
export function distanceKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const rad = Math.PI / 180;
  const x = (b.longitude - a.longitude) * rad * Math.cos(((a.latitude + b.latitude) / 2) * rad);
  const y = (b.latitude - a.latitude) * rad;
  return Math.sqrt(x * x + y * y) * 6371;
}

/** Nearest listed town within 25 km, otherwise null rather than a misleading label. */
export function nearestLocality(point: { latitude: number; longitude: number }, maxKm = 25): { locality: Locality; distanceKm: number } | null {
  let best: { locality: Locality; distanceKm: number } | null = null;
  for (const locality of PS_LOCALITIES) {
    const distance = distanceKm(point, locality);
    if (!best || distance < best.distanceKm) best = { locality, distanceKm: distance };
  }
  return best && best.distanceKm <= maxKm ? best : null;
}

export function findLocality(name: string | null | undefined): Locality | null {
  const text = normalizeSearchText(name ?? "");
  if (!text) return null;
  return PS_LOCALITIES.find(item => normalizeSearchText(item.en) === text || normalizeSearchText(item.ar) === text) ?? null;
}

export function localityLabel(locality: Locality, locale: "ar" | "en"): string {
  return locale === "ar" ? locality.ar : locality.en;
}

export function governorateLabel(locality: Locality, locale: "ar" | "en"): string {
  return GOVERNORATE_NAMES[locality.governorate][locale];
}

/** Stored locality text in the active language when it is a listed town; otherwise as stored. */
export function localityName(stored: string | null | undefined, locale: "ar" | "en"): string {
  const match = findLocality(stored);
  return match ? localityLabel(match, locale) : (stored ?? "");
}

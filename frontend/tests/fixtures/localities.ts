import { normalizeSearchText } from "@/lib/arabic-normalize";

/**
 * Browser-test stand-in for the backend OD-105 locality endpoints (GET /localities,
 * /localities/nearest, /localities/match). A subset of the seeded ps-localities.v1 rows;
 * the real ranking and seed are covered by backend tests.
 */
type Row = [id: string, nameEn: string, nameAr: string, latitude: number, longitude: number, governorate: string, region: "west-bank" | "jerusalem" | "gaza"];
const GOVERNORATES: Record<string, [en: string, ar: string]> = {
  jerusalem: ["Jerusalem", "القدس"], ramallah: ["Ramallah & Al-Bireh", "رام الله والبيرة"], nablus: ["Nablus", "نابلس"], jenin: ["Jenin", "جنين"],
  tubas: ["Tubas", "طوباس"], tulkarm: ["Tulkarm", "طولكرم"], qalqilya: ["Qalqilya", "قلقيلية"], salfit: ["Salfit", "سلفيت"], jericho: ["Jericho", "أريحا"],
  bethlehem: ["Bethlehem", "بيت لحم"], hebron: ["Hebron", "الخليل"], gaza: ["Gaza", "غزة"], "deir-al-balah": ["Deir al-Balah", "دير البلح"],
  "khan-yunis": ["Khan Yunis", "خان يونس"], rafah: ["Rafah", "رفح"],
};
const ROWS: Row[] = [
  ["jerusalem", "Jerusalem", "القدس", 31.778, 35.2354, "jerusalem", "jerusalem"],
  ["beit-hanina", "Beit Hanina", "بيت حنينا", 31.829, 35.219, "jerusalem", "jerusalem"],
  ["ramallah", "Ramallah", "رام الله", 31.9038, 35.2034, "ramallah", "west-bank"],
  ["al-bireh", "Al-Bireh", "البيرة", 31.91, 35.216, "ramallah", "west-bank"],
  ["beitunia", "Beitunia", "بيتونيا", 31.896, 35.164, "ramallah", "west-bank"],
  ["nablus", "Nablus", "نابلس", 32.2211, 35.2544, "nablus", "west-bank"],
  ["jenin", "Jenin", "جنين", 32.4594, 35.3009, "jenin", "west-bank"],
  ["tubas", "Tubas", "طوباس", 32.3209, 35.3698, "tubas", "west-bank"],
  ["tulkarm", "Tulkarm", "طولكرم", 32.3104, 35.0286, "tulkarm", "west-bank"],
  ["qalqilya", "Qalqilya", "قلقيلية", 32.1897, 34.9706, "qalqilya", "west-bank"],
  ["salfit", "Salfit", "سلفيت", 32.0846, 35.1813, "salfit", "west-bank"],
  ["jericho", "Jericho", "أريحا", 31.857, 35.444, "jericho", "west-bank"],
  ["bethlehem", "Bethlehem", "بيت لحم", 31.7054, 35.2024, "bethlehem", "west-bank"],
  ["hebron", "Hebron", "الخليل", 31.5326, 35.0998, "hebron", "west-bank"],
  ["gaza", "Gaza City", "غزة", 31.5017, 34.4668, "gaza", "gaza"],
  ["deir-al-balah", "Deir al-Balah", "دير البلح", 31.417, 34.35, "deir-al-balah", "gaza"],
  ["khan-yunis", "Khan Yunis", "خان يونس", 31.3462, 34.3063, "khan-yunis", "gaza"],
  ["rafah", "Rafah", "رفح", 31.2969, 34.2455, "rafah", "gaza"],
];
export const FIXTURE_LOCALITIES = ROWS.map(([id, nameEn, nameAr, latitude, longitude, governorate, region]) => ({
  id, nameEn, nameAr, governorate, governorateEn: GOVERNORATES[governorate][0], governorateAr: GOVERNORATES[governorate][1], region, latitude, longitude,
}));
export type FixtureLocality = (typeof FIXTURE_LOCALITIES)[number];
export const fixtureLocality = (id: string) => FIXTURE_LOCALITIES.find(item => item.id === id) ?? null;

const bare = (text: string) => text.split(" ").map(word => word.startsWith("ال") && word.length > 3 ? word.slice(2) : word).join(" ").replace(/^(al|el) /, "");
function matches(item: FixtureLocality, query: string) {
  const keys = [item.nameAr, item.nameEn].map(normalizeSearchText).flatMap(key => [key, bare(key)]);
  return keys.some(key => key.startsWith(query) || key.split(" ").some(word => word.startsWith(query)) || key.includes(query));
}
function distanceKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const rad = Math.PI / 180;
  const x = (b.longitude - a.longitude) * rad * Math.cos(((a.latitude + b.latitude) / 2) * rad);
  const y = (b.latitude - a.latitude) * rad;
  return Math.sqrt(x * x + y * y) * 6371;
}

/** Response data for a locality endpoint, or undefined when the path is not one. */
export function localityFixture(url: URL): unknown {
  if (url.pathname === "/localities") {
    const query = normalizeSearchText(url.searchParams.get("search") ?? "");
    const selected = url.searchParams.get("selected");
    const items = query ? FIXTURE_LOCALITIES.filter(item => matches(item, query)).slice(0, 20) : FIXTURE_LOCALITIES.slice(0, 10);
    return { items, selected: selected ? fixtureLocality(selected) : null };
  }
  if (url.pathname === "/localities/nearest") {
    const point = { latitude: Number(url.searchParams.get("latitude")), longitude: Number(url.searchParams.get("longitude")) };
    const best = FIXTURE_LOCALITIES.map(item => ({ item, distance: distanceKm(point, item) })).sort((a, b) => a.distance - b.distance)[0];
    return best && best.distance <= 25 ? { locality: best.item, distanceKm: Math.round(best.distance * 100) / 100 } : { locality: null, distanceKm: null };
  }
  if (url.pathname === "/localities/match") {
    const name = normalizeSearchText(url.searchParams.get("name") ?? "");
    return { locality: FIXTURE_LOCALITIES.find(item => normalizeSearchText(item.nameEn) === name || normalizeSearchText(item.nameAr) === name) ?? null };
  }
  return undefined;
}

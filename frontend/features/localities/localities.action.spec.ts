import { expect, test } from "@playwright/test";
import { normalizeArabic, normalizeSearchText } from "@/lib/arabic-normalize";
import { isReadRequest } from "@/lib/api/read-contract";
import { headquartersAddressLine } from "@/features/company-hq/hq-address";
import { governorateLabel, localityLabel, parseLocality, parseLocalityData, prepareLocalityOperation } from "./localities-contract";

const ramallah = {
  id: "ramallah", nameAr: "رام الله", nameEn: "Ramallah", governorate: "ramallah",
  governorateAr: "رام الله والبيرة", governorateEn: "Ramallah & Al-Bireh", region: "west-bank", latitude: 31.9038, longitude: 35.2034,
};
const scope = { userId: "user-a", companyId: "company-a" };

test("Arabic normalization folds hamza, taa marbuta, alef maqsura, diacritics, tatweel and digits", () => {
  expect(normalizeArabic("أريحا")).toBe("اريحا");
  expect(normalizeArabic("إذنا")).toBe(normalizeArabic("اذنا"));
  expect(normalizeArabic("آمنة")).toBe("امنه");
  expect(normalizeArabic("مُصْطَفى")).toBe("مصطفي");
  expect(normalizeArabic("قـــلقيلية")).toBe("قلقيليه");
  expect(normalizeSearchText("  Beit   SAHOUR ")).toBe("beit sahour");
  expect(normalizeSearchText("٣١")).toBe("31");
});

test("OD-105 locality reads map to the backend reference endpoints only", () => {
  expect(prepareLocalityOperation({ kind: "search", search: "" })).toBe("localities");
  expect(prepareLocalityOperation({ kind: "search", search: "رام الله", selected: "gaza" })).toBe(`localities?search=${encodeURIComponent("رام الله").replace(/%20/g, "+")}&selected=gaza`);
  expect(prepareLocalityOperation({ kind: "nearest", latitude: 31.9038, longitude: 35.2034 })).toBe("localities/nearest?latitude=31.9038&longitude=35.2034");
  expect(prepareLocalityOperation({ kind: "match", name: " Ramallah " })).toBe("localities/match?name=Ramallah");
  for (const invalid of [
    { kind: "search", search: "x".repeat(101) },
    { kind: "search", search: "", selected: "Not An Id" },
    { kind: "search", search: "", companyId: "company-b" },
    { kind: "nearest", latitude: 91, longitude: 35 },
    { kind: "nearest", latitude: Number.NaN, longitude: 35 },
    { kind: "nearest", latitude: "31", longitude: 35 },
    { kind: "match", name: "  " },
    { kind: "match", name: "x".repeat(161) },
    { kind: "zones" },
    null,
  ])
    expect(prepareLocalityOperation(invalid)).toBeNull();
});

test("the same-origin read route accepts only valid locality reads", () => {
  expect(isReadRequest({ area: "localities", scope, operation: { kind: "search", search: "nab" } })).toBe(true);
  expect(isReadRequest({ area: "localities", scope, operation: { kind: "nearest", latitude: 31.9, longitude: 35.2 } })).toBe(true);
  expect(isReadRequest({ area: "localities", scope, operation: { kind: "search", search: "nab", input: {} } })).toBe(false);
  expect(isReadRequest({ area: "localities", scope, operation: { kind: "match", name: "" } })).toBe(false);
  expect(isReadRequest({ area: "localities", scope: { userId: "user-a" }, operation: { kind: "search", search: "" } })).toBe(false);
});

test("locality responses are validated before reaching the UI", () => {
  expect(parseLocality(ramallah)).toEqual(ramallah);
  expect(parseLocality({ ...ramallah, region: "elsewhere" })).toBeNull();
  expect(parseLocality({ ...ramallah, id: "Ramallah City" })).toBeNull();
  expect(parseLocality({ ...ramallah, latitude: 200 })).toBeNull();
  expect(parseLocalityData({ kind: "search", search: "ram", selected: "ramallah" }, { items: [ramallah], selected: ramallah }))
    .toEqual({ kind: "search", items: [ramallah], selected: ramallah });
  // A selected record must be the one asked for; malformed rows reject the whole page.
  expect(parseLocalityData({ kind: "search", search: "ram", selected: "gaza" }, { items: [], selected: ramallah })).toBeNull();
  expect(parseLocalityData({ kind: "search", search: "ram" }, { items: [{ ...ramallah, nameEn: "" }], selected: null })).toBeNull();
  expect(parseLocalityData({ kind: "nearest", latitude: 31.9, longitude: 35.2 }, { locality: ramallah, distanceKm: 0.03 }))
    .toEqual({ kind: "nearest", locality: ramallah, distanceKm: 0.03 });
  expect(parseLocalityData({ kind: "nearest", latitude: 48.8, longitude: 2.3 }, { locality: null, distanceKm: null }))
    .toEqual({ kind: "nearest", locality: null, distanceKm: null });
  expect(parseLocalityData({ kind: "nearest", latitude: 31.9, longitude: 35.2 }, { locality: ramallah, distanceKm: 40 })).toBeNull();
  expect(parseLocalityData({ kind: "match", name: "Ramallah" }, { locality: ramallah })).toEqual({ kind: "match", locality: ramallah });
  expect(parseLocalityData({ kind: "match", name: "Unlisted" }, { locality: null })).toEqual({ kind: "match", locality: null });
  expect(parseLocalityData({ kind: "match", name: "Ramallah" }, {})).toBeNull();
});

test("labels and the headquarters address line follow the active language", () => {
  const locality = parseLocality(ramallah);
  if (!locality) throw new Error("Expected a parsed locality");
  expect(localityLabel(locality, "ar")).toBe("رام الله");
  expect(governorateLabel(locality, "en")).toBe("Ramallah & Al-Bireh");
  const hq = { locality: "Ramallah", street: "Al-Irsal Street", landmark: null, address: null };
  expect(headquartersAddressLine(hq, "ar", "رام الله")).toBe("رام الله، Al-Irsal Street");
  // Until the town is resolved the stored label is shown as stored.
  expect(headquartersAddressLine(hq, "en")).toBe("Ramallah, Al-Irsal Street");
  expect(headquartersAddressLine({ locality: null, street: null, landmark: null, address: "Legacy address" }, "en")).toBe("Legacy address");
});

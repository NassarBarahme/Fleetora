import { expect, test } from "@playwright/test";
import { normalizeArabic, normalizeSearchText } from "@/lib/arabic-normalize";
import { PS_LOCALITIES, PS_LOCALITIES_VERSION } from "@/lib/localities/ps-localities.v1";
import { findLocality, localityName, nearestLocality, searchLocalities } from "@/lib/localities/search";

test("OD-25 the static list is versioned, complete and inside Palestine", () => {
  expect(PS_LOCALITIES_VERSION).toBe("ps-localities.v1");
  expect(PS_LOCALITIES.length).toBeGreaterThanOrEqual(140);
  expect(new Set(PS_LOCALITIES.map(item => item.id)).size).toBe(PS_LOCALITIES.length);
  for (const region of ["west-bank", "jerusalem", "gaza"] as const)
    expect(PS_LOCALITIES.filter(item => item.region === region).length).toBeGreaterThan(10);
  for (const item of PS_LOCALITIES) {
    expect(item.en.trim()).not.toBe("");
    expect(item.ar).toMatch(/[؀-ۿ]/);
    expect(item.latitude).toBeGreaterThan(31.2); expect(item.latitude).toBeLessThan(32.6);
    expect(item.longitude).toBeGreaterThan(34.2); expect(item.longitude).toBeLessThan(35.6);
  }
});

test("Arabic normalization folds hamza, taa marbuta, alef maqsura, diacritics, tatweel and digits", () => {
  expect(normalizeArabic("أريحا")).toBe("اريحا");
  expect(normalizeArabic("إذنا")).toBe(normalizeArabic("اذنا"));
  expect(normalizeArabic("آمنة")).toBe("امنه");
  expect(normalizeArabic("مُصْطَفى")).toBe("مصطفي");
  expect(normalizeArabic("قـــلقيلية")).toBe("قلقيليه");
  expect(normalizeSearchText("  Beit   SAHOUR ")).toBe("beit sahour");
  expect(normalizeSearchText("٣١")).toBe("31");
});

test("UX-01 locality search matches Arabic variants, English and partial words without the article", () => {
  expect(searchLocalities("رام الله")[0]?.id).toBe("ramallah");
  expect(searchLocalities("اريحا")[0]?.id).toBe("jericho");
  expect(searchLocalities("خليل")[0]?.id).toBe("hebron");
  expect(searchLocalities("nablus")[0]?.id).toBe("nablus");
  expect(searchLocalities("khan")[0]?.id).toBe("khan-yunis");
  expect(searchLocalities("قلقيلية").map(item => item.id)).toContain("qalqilya");
  expect(searchLocalities("zzzz")).toEqual([]);
  expect(searchLocalities("").length).toBeGreaterThan(0);
  expect(searchLocalities("").length).toBeLessThanOrEqual(10);
});

test("the nearest town label uses straight-line distance from the pin", () => {
  expect(nearestLocality({ latitude: 31.9040, longitude: 35.2030 })?.locality.id).toBe("ramallah");
  expect(nearestLocality({ latitude: 31.5020, longitude: 34.4670 })?.locality.id).toBe("gaza");
  expect(nearestLocality({ latitude: 31.5330, longitude: 35.0990 })?.locality.id).toBe("hebron");
  expect(nearestLocality({ latitude: 31.9040, longitude: 35.2030 })?.distanceKm).toBeLessThan(1);
  // Far away from every listed town: no misleading label.
  expect(nearestLocality({ latitude: 48.85, longitude: 2.35 })).toBeNull();
});

test("stored locality text is shown in the active language when it matches the list", () => {
  expect(findLocality("Ramallah")?.id).toBe("ramallah");
  expect(findLocality("رام الله")?.id).toBe("ramallah");
  expect(localityName("Ramallah", "ar")).toBe("رام الله");
  expect(localityName("رام الله", "en")).toBe("Ramallah");
  expect(localityName("Unlisted village", "ar")).toBe("Unlisted village");
});

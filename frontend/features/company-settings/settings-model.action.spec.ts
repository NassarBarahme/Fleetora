import { expect, test } from "@playwright/test";
import { SETTINGS_SECTIONS, sectionFromHash } from "./settings-sections";
import { isProfileDirty, profilePayload, profileValuesOf } from "./settings-form";
import { guardedNavigation } from "./leave-guard";

test("OD-211 sections are Branding, Profile, Headquarters, Subscription, with no Operations or Notifications", () => {
  expect([...SETTINGS_SECTIONS]).toEqual(["branding", "profile", "headquarters", "subscription"]);
});

test("the URL hash selects a section; unknown or empty hashes fall back to the first section", () => {
  expect(sectionFromHash("#headquarters")).toBe("headquarters");
  expect(sectionFromHash("#subscription")).toBe("subscription");
  expect(sectionFromHash("headquarters")).toBe("headquarters");
  expect(sectionFromHash("")).toBe("branding");
  expect(sectionFromHash("#operations")).toBe("branding");
  expect(sectionFromHash("#notifications")).toBe("branding");
});

const company = { name: "Fixture Logistics", phone: "0591234567", address: "Al-Irsal Street" };

test("a profile is clean until a value really changes; surrounding spaces and null fields do not count", () => {
  const saved = profileValuesOf({ ...company, phone: null, address: null });
  expect(saved).toEqual({ name: "Fixture Logistics", phone: "", address: "" });
  expect(isProfileDirty(saved, { ...saved })).toBe(false);
  expect(isProfileDirty(saved, { ...saved, name: "  Fixture Logistics  " })).toBe(false);
  expect(isProfileDirty(saved, { ...saved, phone: "0591" })).toBe(true);
  expect(isProfileDirty(saved, { ...saved, name: "Fixture Logistics 2" })).toBe(true);
});

test("the payload trims every field and sends exactly the writable fields", () => {
  expect(profilePayload({ name: "  Acme  ", phone: " 0591 ", address: "  " })).toEqual({ name: "Acme", phone: "0591", address: "" });
});

const here = new URL("https://app.example.test/app/settings#profile");
const plain = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, button: 0 };
test("the leave guard asks for in-app navigation to another page only", () => {
  expect(guardedNavigation({ href: "https://app.example.test/app/parcels", target: "" }, here, plain)).toBe("/app/parcels");
  expect(guardedNavigation({ href: "https://app.example.test/app/parcels?tab=a#x", target: "_self" }, here, plain)).toBe("/app/parcels?tab=a#x");
  // The same page, a hash change (section navigation), another origin, a new tab, a download and a modified click are not guarded.
  expect(guardedNavigation({ href: "https://app.example.test/app/settings#headquarters", target: "" }, here, plain)).toBeNull();
  expect(guardedNavigation({ href: "https://elsewhere.test/app/parcels", target: "" }, here, plain)).toBeNull();
  expect(guardedNavigation({ href: "https://app.example.test/app/parcels", target: "_blank" }, here, plain)).toBeNull();
  expect(guardedNavigation({ href: "https://app.example.test/app/parcels", target: "", download: true }, here, plain)).toBeNull();
  expect(guardedNavigation({ href: "https://app.example.test/app/parcels", target: "" }, here, { ...plain, ctrlKey: true })).toBeNull();
  expect(guardedNavigation({ href: "https://app.example.test/app/parcels", target: "" }, here, { ...plain, button: 1 })).toBeNull();
  expect(guardedNavigation({ href: "mailto:a@b.test", target: "" }, here, plain)).toBeNull();
});

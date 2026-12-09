import { expect, test } from "@playwright/test";
import { nameConfirmed, typedNameCopy } from "./typed-confirmation";

test.describe("typed company-name confirmation", () => {
  test("matches the exact name after trimming the typed text", () => {
    expect(nameConfirmed("Al-Quds Express", "Al-Quds Express")).toBe(true);
    expect(nameConfirmed("  Al-Quds Express \n", "Al-Quds Express")).toBe(true);
    expect(nameConfirmed("Al-Quds Express", "  Al-Quds Express  ")).toBe(true);
  });
  test("is case-sensitive and does not forgive missing, extra or different characters", () => {
    expect(nameConfirmed("al-quds express", "Al-Quds Express")).toBe(false);
    expect(nameConfirmed("Al-Quds Expres", "Al-Quds Express")).toBe(false);
    expect(nameConfirmed("Al-Quds Express 2", "Al-Quds Express")).toBe(false);
    expect(nameConfirmed("Al-Quds  Express", "Al-Quds Express")).toBe(false);
    expect(nameConfirmed("", "Al-Quds Express")).toBe(false);
    expect(nameConfirmed("   ", "Al-Quds Express")).toBe(false);
  });
  test("works for Arabic names", () => {
    expect(nameConfirmed("شركة القدس للتوصيل", "شركة القدس للتوصيل")).toBe(true);
    expect(nameConfirmed("شركة القدس", "شركة القدس للتوصيل")).toBe(false);
  });
  test("never confirms an empty company name", () => {
    expect(nameConfirmed("", "")).toBe(false);
    expect(nameConfirmed("  ", "  ")).toBe(false);
  });
  test("has English and Arabic copy", () => {
    for (const [en, ar] of Object.values(typedNameCopy)) expect(en && ar).toBeTruthy();
  });
});

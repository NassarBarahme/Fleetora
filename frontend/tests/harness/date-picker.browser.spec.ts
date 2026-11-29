import { expect, test, type Page } from "@playwright/test";

const submitted = (page: Page) => page.getByLabel("Submitted values");
async function open(page: Page, locale: "en" | "ar" = "en") {
  await page.context().addCookies([{ name: "fleetora_locale", value: locale, url: "http://localhost:3100" }]);
  // 22:30Z on 28 Nov 2026 is already 29 Nov (00:30) in Asia/Hebron.
  await page.clock.setFixedTime(new Date("2026-11-28T22:30:00Z"));
  await page.goto("/test-date-picker");
}

test.describe("shared DatePicker", () => {
  test.use({ timezoneId: "America/Los_Angeles" });
  test.beforeEach(({ page }) => { page.on("pageerror", error => console.log(`PAGEERROR ${error.message}`)); page.on("console", message => { if (message.type() === "error") console.log(`CONSOLE ${message.text().slice(0, 300)}`); }); });

  test("focus opens a Saturday-first calendar, highlights Hebron today and selects a day", async ({ page }) => {
    await open(page);
    const field = page.getByLabel("Delivery date", { exact: true });
    await expect(field).toHaveValue("10/11/2026");
    await field.click();
    const calendar = page.getByRole("grid", { name: "November 2026" });
    await expect(calendar).toBeVisible();
    await expect(field).toBeFocused();
    // DayPicker hides the weekday row from assistive tech (day buttons carry full names).
    await expect(calendar.locator("thead th").first()).toHaveAttribute("aria-label", "Saturday");
    await expect(calendar.locator("[data-today]")).toHaveText("29");
    await calendar.getByRole("button", { name: /November 12th, 2026/ }).click();
    await expect(field).toHaveValue("12/11/2026");
    await expect(calendar).toHaveCount(0);
    await expect(page.locator('input[type="hidden"][name="single"]')).toHaveValue("2026-11-12");
  });

  test("Tab focus opens the calendar; programmatic focus after an invalid submit does not", async ({ page }) => {
    await open(page);
    await page.getByLabel("Delivery date", { exact: true }).fill("bad");
    await page.getByRole("button", { name: "Save values" }).click();
    await expect(page.getByLabel("Delivery date", { exact: true })).toBeFocused();
    await expect(page.getByRole("grid")).toHaveCount(0);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Payment time", { exact: true })).toBeFocused();
    await expect(page.getByRole("grid")).toBeVisible();
  });

  test("keyboard moves into the grid, navigates, selects and Escape returns focus", async ({ page }) => {
    await open(page);
    const field = page.getByLabel("Delivery date", { exact: true });
    await field.focus();
    await field.press("ArrowDown");
    await expect(page.getByRole("button", { name: /November 10th, 2026/ })).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("button", { name: /November 18th, 2026/ })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(field).toHaveValue("18/11/2026");
    await expect(field).toBeFocused();
    await field.press("ArrowDown");
    await expect(page.getByRole("button", { name: /November 18th, 2026/ })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("grid")).toHaveCount(0);
    await expect(field).toBeFocused();
  });

  test("typing dd/MM/yyyy validates format and min/max with own messages; clear empties the value", async ({ page }) => {
    await open(page);
    const field = page.getByLabel("Delivery date", { exact: true });
    await field.fill("31/02/2026");
    await page.getByLabel("Payment time", { exact: true }).fill("28/11/2026 1:05 PM");
    await page.getByRole("button", { name: "Save values" }).click();
    await expect(submitted(page)).toHaveText("");
    await expect(page.getByText("Enter a valid date using dd/MM/yyyy.")).toBeVisible();
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await field.fill("28/11/2026");
    await page.getByRole("button", { name: "Save values" }).click();
    await expect(submitted(page)).toHaveText("");
    await expect(page.getByText("Choose a date between 02/11/2026 and 27/11/2026.")).toBeVisible();
    await field.click();
    await expect(page.getByRole("button", { name: /November 28th, 2026/ })).toBeDisabled();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Clear Delivery date" }).click();
    await expect(field).toHaveValue("");
    await expect(field).toBeFocused();
    await page.getByRole("button", { name: "Save values" }).click();
    // OD-34: 1:05 PM Hebron wall time is 11:05Z, independent of the browser's Los Angeles zone.
    await expect(submitted(page)).toHaveText("|2026-11-28T11:05:00.000Z||");
  });

  test("date-time picks a day then a time in Hebron wall time", async ({ page }) => {
    await open(page);
    const field = page.getByLabel("Payment time", { exact: true });
    await field.click();
    await page.getByRole("button", { name: /November 29th, 2026/ }).click();
    const time = page.getByLabel("Time", { exact: true });
    await expect(time).toBeFocused();
    await time.fill("9:30 AM");
    await time.press("Enter");
    await expect(field).toHaveValue("29/11/2026 9:30 AM");
    await page.getByRole("button", { name: "Save values" }).click();
    await expect(submitted(page)).toHaveText("2026-11-10|2026-11-29T07:30:00.000Z||");
  });

  test("range: one field, start then end, presets in Hebron days, typing and reset", async ({ page }) => {
    await open(page);
    const field = page.getByLabel("Period", { exact: true });
    await field.click();
    await page.getByRole("button", { name: /November 3rd, 2026/ }).click();
    await expect(page.getByRole("grid")).toBeVisible();
    await page.getByRole("button", { name: /November 6th, 2026/ }).click();
    await expect(field).toHaveValue("03/11/2026 – 06/11/2026");
    await page.getByLabel("Payment time", { exact: true }).fill("28/11/2026 1:05 PM");
    await page.getByRole("button", { name: "Save values" }).click();
    await expect(submitted(page)).toHaveText("2026-11-10|2026-11-28T11:05:00.000Z|2026-11-03|2026-11-06");
    for (const [preset, text, values] of [
      ["Today", "29/11/2026 – 29/11/2026", "2026-11-29|2026-11-29"],
      ["Yesterday", "28/11/2026 – 28/11/2026", "2026-11-28|2026-11-28"],
      ["Last 7 days", "23/11/2026 – 29/11/2026", "2026-11-23|2026-11-29"],
      ["This month", "01/11/2026 – 29/11/2026", "2026-11-01|2026-11-29"],
      ["Last month", "01/10/2026 – 31/10/2026", "2026-10-01|2026-10-31"],
    ]) {
      await field.click();
      await page.getByRole("button", { name: preset, exact: true }).click();
      await expect(field).toHaveValue(text);
      await page.getByRole("button", { name: "Save values" }).click();
      await expect(submitted(page)).toHaveText(`2026-11-10|2026-11-28T11:05:00.000Z|${values}`);
    }
    await field.fill("05/11/2026 - 01/11/2026");
    await page.getByRole("button", { name: "Save values" }).click();
    await expect(page.getByText("Enter a valid range using dd/MM/yyyy – dd/MM/yyyy.")).toBeVisible();
    await field.fill("01/11/2026 - 05/11/2026");
    await page.getByRole("button", { name: "Save values" }).click();
    await expect(submitted(page)).toHaveText("2026-11-10|2026-11-28T11:05:00.000Z|2026-11-01|2026-11-05");
    await page.getByRole("button", { name: "Reset values" }).click();
    await expect(field).toHaveValue("");
    await expect(page.getByLabel("Delivery date", { exact: true })).toHaveValue("10/11/2026");
  });

  test("Arabic: RTL calendar, Arabic month and weekday names, Latin digits, Arabic labels", async ({ page }) => {
    await open(page, "ar");
    const field = page.getByLabel("Delivery date", { exact: true });
    await field.click();
    const calendar = page.getByRole("grid", { name: /نوفمبر/ });
    await expect(calendar).toBeVisible();
    await expect(page.locator("[data-slot='date-picker-calendar']")).toHaveAttribute("dir", "rtl");
    await expect(calendar.locator("thead th").first()).toHaveAttribute("aria-label", /السبت/);
    await expect(calendar.locator("[data-today]")).toHaveText("29");
    await expect(page.getByRole("button", { name: "اذهب إلى الشهر التالي" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "مسح Delivery date" })).toBeVisible();
    await page.getByLabel("Period", { exact: true }).click();
    await expect(page.getByRole("button", { name: "آخر ٧ أيام", exact: true })).toBeVisible();
  });

  test("390px: the calendar button opens a bottom sheet; typing stays in the field", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    const field = page.getByLabel("Delivery date", { exact: true });
    await field.click();
    await expect(page.getByRole("grid")).toHaveCount(0);
    await field.fill("11/11/2026");
    await page.getByRole("button", { name: "Open calendar for Delivery date" }).click();
    const sheet = page.getByRole("dialog", { name: "Delivery date" });
    await expect(sheet).toBeVisible();
    const box = await sheet.boundingBox();
    expect(box && Math.round(box.y + box.height)).toBe(844);
    expect(box && Math.round(box.width)).toBe(390);
    await expect(sheet.locator("[data-selected] button")).toHaveText("11");
    await sheet.getByRole("button", { name: /November 13th, 2026/ }).click();
    await expect(sheet).toHaveCount(0);
    await expect(field).toHaveValue("13/11/2026");
    await page.getByRole("button", { name: "Open calendar for Period" }).click();
    await page.getByRole("dialog", { name: "Period" }).getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Open calendar for Period" })).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});

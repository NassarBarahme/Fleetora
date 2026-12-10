import type { Page } from "@playwright/test";
import { translate } from "@/lib/i18n";

/**
 * Signs out of the company app (OD-220): from the header user menu on desktop (1024px and wider),
 * from the mobile navigation below that. Works in English and Arabic.
 */
export async function signOut(page: Page) {
  const width = page.viewportSize()?.width ?? 1280;
  const logOut = new RegExp(`^(${translate("en", "Log out")}|${translate("ar", "Log out")})$`);
  if (width >= 1024) {
    await page.getByRole("button", { name: new RegExp(`^(${translate("en", "Account menu")}|${translate("ar", "Account menu")}):`) }).click();
    await page.getByRole("menuitem", { name: logOut }).click();
    return;
  }
  await page.getByRole("button", { name: new RegExp(`^(${translate("en", "Open navigation")}|${translate("ar", "Open navigation")})$`) }).click();
  await page.getByRole("dialog").getByRole("button", { name: logOut }).click();
}

/** Switches the page language from the header user menu (desktop) or the mobile navigation, then leaves the navigation closed. */
export async function chooseLanguage(page: Page, target: "en" | "ar") {
  const key = target === "ar" ? "Switch language to Arabic" : "Switch language to English";
  const label = new RegExp(`^(${translate("en", key)}|${translate("ar", key)})$`);
  if ((page.viewportSize()?.width ?? 1280) >= 1024) {
    await page.getByRole("button", { name: new RegExp(`^(${translate("en", "Account menu")}|${translate("ar", "Account menu")}):`) }).click();
    await page.getByRole("menuitemradio", { name: label }).click();
    return;
  }
  await page.getByRole("button", { name: new RegExp(`^(${translate("en", "Open navigation")}|${translate("ar", "Open navigation")})$`) }).click();
  await page.getByRole("dialog").getByRole("button", { name: label }).click();
  await page.keyboard.press("Escape");
}

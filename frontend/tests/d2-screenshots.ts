import { expect, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import path from "node:path";

export async function d2Screenshot(page: Page, name: string, { waitForSettled = true } = {}) {
  const root = process.env.FLEETORA_D2_SCREENSHOT_ROOT;
  const stage = process.env.FLEETORA_D2_SCREENSHOT_STAGE;
  if (!root || !["before", "after"].includes(stage ?? "")) return;
  const directory = path.join(root, stage!);
  await mkdir(directory, { recursive: true });
  if (waitForSettled) await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  // Prove the page is interactive before capturing SSR inputs or entrance motion.
  const language = page.getByRole("button", { name: /^(Language|اللغة)$/, exact: true });
  await language.click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(language).toBeFocused();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(directory, `${name}.png`), fullPage: true, animations: "disabled", caret: "initial" });
}

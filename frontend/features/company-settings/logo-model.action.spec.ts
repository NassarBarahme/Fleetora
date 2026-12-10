import { expect, test } from "@playwright/test";
import { CROP_MAX_ZOOM, cropPosition, cropSourceRect, initialCrop, moveCrop, nudgeCrop, zoomCrop } from "./logo-crop";
import { checkLogoDimensions, checkLogoFile, logoProblemMessage } from "./logo-file";
import { resolveLogoVersion } from "@/features/companies/company-logo-store";

const view = 280;

test("OD-215 the first crop covers the square view and is centred on a wide, a tall and a square picture", () => {
  for (const natural of [{ width: 800, height: 400 }, { width: 300, height: 900 }, { width: 500, height: 500 }]) {
    const crop = initialCrop(natural, view);
    expect(crop.zoom).toBe(1);
    const rect = cropSourceRect(crop, natural, view);
    expect(rect.size).toBeCloseTo(Math.min(natural.width, natural.height), 6);
    expect(rect.sx + rect.size / 2).toBeCloseTo(natural.width / 2);
    expect(rect.sy + rect.size / 2).toBeCloseTo(natural.height / 2);
  }
});

test("moving never uncovers the view: the picture stays inside it at every zoom", () => {
  const natural = { width: 800, height: 400 };
  let crop = zoomCrop(initialCrop(natural, view), natural, view, 2);
  for (const [dx, dy] of [[-9999, 0], [9999, 0], [0, -9999], [0, 9999], [37, -12]]) {
    crop = moveCrop(crop, natural, view, dx, dy);
    const rect = cropSourceRect(crop, natural, view);
    expect(rect.sx).toBeGreaterThanOrEqual(-1e-9);
    expect(rect.sy).toBeGreaterThanOrEqual(-1e-9);
    expect(rect.sx + rect.size).toBeLessThanOrEqual(natural.width + 1e-9);
    expect(rect.sy + rect.size).toBeLessThanOrEqual(natural.height + 1e-9);
  }
});

test("zooming keeps the centre of the view where it was and is limited to 1x..4x", () => {
  const natural = { width: 1000, height: 1000 };
  const start = moveCrop(initialCrop(natural, view), natural, view, 0, 0);
  const before = cropSourceRect(zoomCrop(start, natural, view, 2), natural, view);
  const centre = { x: before.sx + before.size / 2, y: before.sy + before.size / 2 };
  const after = cropSourceRect(zoomCrop(zoomCrop(start, natural, view, 2), natural, view, 3), natural, view);
  expect(after.sx + after.size / 2).toBeCloseTo(centre.x, 5);
  expect(after.sy + after.size / 2).toBeCloseTo(centre.y, 5);
  expect(after.size).toBeCloseTo(natural.width / 3, 5);
  expect(zoomCrop(start, natural, view, 0.2).zoom).toBe(1);
  expect(zoomCrop(start, natural, view, 99).zoom).toBe(CROP_MAX_ZOOM);
  expect(CROP_MAX_ZOOM).toBe(4);
});

test("arrow keys move the picture by steps and the larger step moves further; moves are clamped", () => {
  const natural = { width: 1200, height: 600 };
  const zoomed = zoomCrop(initialCrop(natural, view), natural, view, 2);
  const left = nudgeCrop(zoomed, natural, view, "ArrowLeft", false);
  const far = nudgeCrop(zoomed, natural, view, "ArrowLeft", true);
  const a = cropSourceRect(zoomed, natural, view), b = cropSourceRect(left, natural, view), c = cropSourceRect(far, natural, view);
  expect(b.sx).toBeGreaterThan(a.sx);
  expect(c.sx - a.sx).toBeGreaterThan(b.sx - a.sx);
  expect(nudgeCrop(zoomed, natural, view, "Enter", false)).toBe(zoomed);
  const up = cropSourceRect(nudgeCrop(zoomed, natural, view, "ArrowDown", false), natural, view);
  expect(up.sy).toBeLessThan(a.sy + 1e-9);
});

test("the crop reports where it is as a percentage of the room it has to move in", () => {
  const wide = { width: 800, height: 400 };
  const start = initialCrop(wide, view);
  expect(cropPosition(start, wide, view)).toEqual({ across: 50, down: 50 });
  const left = moveCrop(start, wide, view, -9999, 0);
  expect(cropPosition(left, wide, view)).toEqual({ across: 100, down: 50 });
  expect(cropPosition(moveCrop(start, wide, view, 9999, 0), wide, view).across).toBe(0);
  const zoomed = zoomCrop(start, wide, view, 2);
  expect(cropPosition(moveCrop(zoomed, wide, view, 0, 9999), wide, view).down).toBe(0);
});

test("OD-215 the browser refuses what the server would refuse, before anything is sent", () => {
  expect(checkLogoFile({ type: "image/png", size: 1000 })).toBeNull();
  expect(checkLogoFile({ type: "image/jpeg", size: 1_048_576 })).toBeNull();
  expect(checkLogoFile({ type: "image/webp", size: 5 })).toBeNull();
  for (const type of ["image/svg+xml", "image/gif", "application/pdf", "text/html", ""]) expect(checkLogoFile({ type, size: 10 }), type).toBe("type");
  expect(checkLogoFile({ type: "image/png", size: 1_048_577 })).toBe("size");
  expect(checkLogoFile({ type: "image/png", size: 0 })).toBe("empty");
  expect(checkLogoDimensions(128, 128)).toBeNull();
  expect(checkLogoDimensions(2048, 2048)).toBeNull();
  for (const [w, h] of [[127, 500], [500, 127], [2049, 500], [500, 2049], [0, 0]]) expect(checkLogoDimensions(w, h), `${w}x${h}`).toBe("dimensions");
});

test("every logo problem has an English and an Arabic message that says what to do", () => {
  for (const problem of ["type", "size", "empty", "dimensions", "unreadable", "invalid", "svg", "tooLarge", "limited", "readOnly", "forbidden", "failed", "removeFailed"] as const)
    for (const locale of ["en", "ar"] as const) expect(logoProblemMessage(problem, locale).length, `${problem}/${locale}`).toBeGreaterThan(12);
  expect(logoProblemMessage("svg", "en")).toMatch(/SVG/);
  expect(logoProblemMessage("size", "en")).toMatch(/1 MB/);
  expect(logoProblemMessage("dimensions", "en")).toMatch(/128.*2048/);
});

test("OD-216 an upload in this tab wins only until the session itself reports a different logo version", () => {
  const own = "company-1";
  expect(resolveLogoVersion(null, own, 3)).toBe(3);
  expect(resolveLogoVersion(null, own, null)).toBeNull();
  expect(resolveLogoVersion(null, own, undefined)).toBeNull();
  expect(resolveLogoVersion({ companyId: own, base: 3, version: 4 }, own, 3)).toBe(4);
  expect(resolveLogoVersion({ companyId: own, base: 3, version: null }, own, 3)).toBeNull();
  expect(resolveLogoVersion({ companyId: own, base: 3, version: 4 }, own, 7)).toBe(7);
  expect(resolveLogoVersion({ companyId: "company-2", base: 3, version: 4 }, own, 3)).toBe(3);
  expect(resolveLogoVersion({ companyId: own, base: null, version: 1 }, own, undefined)).toBe(1);
});

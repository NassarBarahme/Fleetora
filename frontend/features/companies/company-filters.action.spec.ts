import { expect, test } from "@playwright/test";
import { companiesQuery, filterRequest, readFilters, SORT_OPTIONS, writeFilters } from "./company-filters";
import { isCompanyPage } from "./company-contract";

const params = (query: string) => new URLSearchParams(query);

test.describe("company list subscription filters and sorting", () => {
  test("reads valid filters from the URL and ignores anything invalid", () => {
    expect(readFilters(params("phase=GRACE&expires=30&near=1&sort=expires-asc"))).toEqual({ phase: "GRACE", expires: 30, near: true, sort: "expires-asc" });
    expect(readFilters(params(""))).toEqual({ phase: "", expires: 0, near: false, sort: "" });
    expect(readFilters(params("phase=EXPIRED&expires=14&near=yes&sort=plan"))).toEqual({ phase: "", expires: 0, near: false, sort: "" });
    expect(readFilters(params("expires=7"))).toMatchObject({ expires: 7 });
    expect(readFilters(params("expires=60"))).toMatchObject({ expires: 60 });
  });
  test("builds the API request with only the filters in use", () => {
    expect(filterRequest({ phase: "", expires: 0, near: false, sort: "" })).toEqual({});
    expect(filterRequest({ phase: "READ_ONLY", expires: 7, near: true, sort: "name-desc" })).toEqual({ phase: "READ_ONLY", expiresWithinDays: 7, nearLimit: true, sort: "name", direction: "desc" });
    expect(filterRequest({ phase: "", expires: 0, near: false, sort: "oldest" })).toEqual({ sort: "createdAt", direction: "asc" });
    expect(filterRequest({ phase: "", expires: 0, near: false, sort: "expires-asc" })).toEqual({ sort: "expiresAt", direction: "asc" });
  });
  test("writes only the filters in use to the URL", () => {
    const url = new URL("https://x.invalid/platform/companies?status=ACTIVE&phase=GRACE");
    writeFilters(url, { phase: "", expires: 30, near: true, sort: "name-asc" });
    expect(url.searchParams.get("status")).toBe("ACTIVE");
    expect(url.searchParams.has("phase")).toBe(false);
    expect(url.searchParams.get("expires")).toBe("30");
    expect(url.searchParams.get("near")).toBe("1");
    expect(url.searchParams.get("sort")).toBe("name-asc");
    writeFilters(url, { phase: "", expires: 0, near: false, sort: "" });
    expect(["expires", "near", "sort", "phase"].some((key) => url.searchParams.has(key))).toBe(false);
  });
  test("offers newest first as the default and a label for every sort in both languages", () => {
    expect(SORT_OPTIONS[0]?.value).toBe("");
    expect(SORT_OPTIONS.map((option) => option.value)).toEqual(["", "oldest", "name-asc", "name-desc", "expires-asc", "expires-desc"]);
    for (const option of SORT_OPTIONS) expect(option.label[0] && option.label[1]).toBeTruthy();
  });
  test("BFF validates the optional filters and rejects anything else", () => {
    expect(companiesQuery({ phase: "GRACE", expiresWithinDays: 60, nearLimit: true, sort: "expiresAt", direction: "desc" })).toEqual({ phase: "GRACE", expiresWithinDays: "60", nearLimit: "true", sort: "expiresAt", direction: "desc" });
    expect(companiesQuery({})).toEqual({});
    for (const bad of [{ phase: "EXPIRED" }, { expiresWithinDays: 14 }, { expiresWithinDays: "7" }, { nearLimit: "true" }, { sort: "plan" }, { direction: "up" }, { sort: "name", direction: 1 }])
      expect(companiesQuery(bad)).toBeNull();
  });
});

const company = { id: "c1", name: "Company", phone: null, address: null, approvalStatus: "ACTIVE", suspended: false, status: "ACTIVE", rejectionReason: null, currency: "ILS", platformPlan: null, revision: 1 };
const page = (item: Record<string, unknown>) => ({ items: [{ ...company, ...item }], page: 1, pageSize: 25, hasNext: false, total: 1, counts: { ALL: 1, PENDING: 0, ACTIVE: 1, SUSPENDED: 0, REJECTED: 0 } });

test("the list contract accepts the subscription end date and rejects a malformed one", () => {
  expect(isCompanyPage(page({ subscriptionPhase: "GRACE", subscriptionEndsOn: "2026-12-01" }))).toBe(true);
  expect(isCompanyPage(page({ subscriptionEndsOn: null }))).toBe(true);
  expect(isCompanyPage(page({}))).toBe(true);
  expect(isCompanyPage(page({ subscriptionEndsOn: "soon" }))).toBe(false);
  expect(isCompanyPage(page({ subscriptionEndsOn: 5 }))).toBe(false);
});

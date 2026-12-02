import { test, expect } from "@playwright/test";
import { readCompanyList } from "./company-list";

test("D2 company totals traverse existing filtered pages and retain only the first review page", async () => {
  const calls: Record<string, unknown>[] = [];
  const result = await readCompanyList(async input => {
    calls.push(input);
    const page = Number(input.page);
    return { status: "ready", data: { items: Array.from({ length: page === 1 ? 100 : 2 }, (_, i) => ({ id: `${page}-${i}`, name: "Company", phone: null, address: null, approvalStatus: "PENDING", suspended: false, status: "PENDING", rejectionReason: null, currency: "ILS", platformPlan: { nameAr: "الباقة القديمة", nameEn: "Legacy", version: 1 }, revision: 1 })), page, hasNext: page === 1 } };
  }, { status: "PENDING", search: "" });
  expect(result).toMatchObject({ status: "ready", total: 102 });
  expect(result.items).toHaveLength(100);
  expect(calls).toEqual([1, 2].map(page => ({ action: "companies", status: "PENDING", search: "", pageSize: 100, page })));
});

test("D2 a failed later page never produces a partial company count", async () => {
  const result = await readCompanyList(async input => Number(input.page) === 1
    ? { status: "ready", data: { items: [], page: 1, hasNext: true } }
    : { status: "forbidden" }, { status: "", search: "" });
  expect(result.status).toBe("forbidden");
  expect(result.total).toBeNull();
});

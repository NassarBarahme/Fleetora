import { test, expect } from "@playwright/test";
import { readCompanyList } from "./company-list";

const company = { id: "c1", name: "Company", phone: null, address: null, approvalStatus: "PENDING", suspended: false, status: "PENDING", rejectionReason: null, currency: "ILS", platformPlan: { nameAr: "الباقة القديمة", nameEn: "Legacy", version: 1 }, revision: 1 };

test("OD-75 company totals come from the server total in one filtered request", async () => {
  const calls: Record<string, unknown>[] = [];
  const result = await readCompanyList(async input => {
    calls.push(input);
    return { status: "ready", data: { items: [company], page: 1, pageSize: 25, hasNext: true, total: 102, counts: { ALL: 140, PENDING: 102, ACTIVE: 30, SUSPENDED: 5, REJECTED: 3 } } };
  }, { status: "PENDING", search: "" });
  expect(result).toMatchObject({ status: "ready", total: 102 });
  expect(result.items).toHaveLength(1);
  expect(calls).toEqual([{ action: "companies", status: "PENDING", search: "", pageSize: 25, page: 1 }]);
});

test("OD-75 a failed or malformed read never produces a company count", async () => {
  const failed = await readCompanyList(async () => ({ status: "forbidden" }), { status: "", search: "" });
  expect(failed).toMatchObject({ status: "forbidden", total: null });
  // A response without the server total is not counted on the client.
  const partial = await readCompanyList(async () => ({ status: "ready", data: { items: [], page: 1, hasNext: true } }), { status: "", search: "" });
  expect(partial).toMatchObject({ status: "unavailable", total: null });
});

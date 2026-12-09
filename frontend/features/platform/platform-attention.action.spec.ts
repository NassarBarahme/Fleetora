import { expect, test } from "@playwright/test";
import { ATTENTION_REASONS, attentionHref, attentionReasonCopy, isAttention, limitKeyCopy, type Attention } from "./platform-attention-contract";

const id = "30000000-0000-4000-8000-000000000001";
const ok = (): Attention => ({
  asOf: "2026-12-09T10:00:00.000Z",
  expiryDays: 14,
  total: 2,
  counts: { READ_ONLY: 1, GRACE: 0, PENDING_APPROVAL: 0, EXPIRING_SOON: 0, NEAR_LIMIT: 1 },
  items: [
    { companyId: id, name: "Al-Quds Express", status: "ACTIVE", endsOn: "2026-11-01", reasons: ["READ_ONLY", "NEAR_LIMIT"], nearLimit: ["drivers"] },
    { companyId: "30000000-0000-4000-8000-000000000002", name: "شركة النور", status: "ACTIVE", endsOn: null, reasons: ["NEAR_LIMIT"], nearLimit: ["staffUsers", "merchants"] },
  ],
});

test.describe("needs-attention contract", () => {
  test("accepts the API response", () => {
    expect(isAttention(ok())).toBe(true);
    expect(isAttention({ ...ok(), total: 0, items: [], counts: { READ_ONLY: 0, GRACE: 0, PENDING_APPROVAL: 0, EXPIRING_SOON: 0, NEAR_LIMIT: 0 } })).toBe(true);
  });
  test("rejects extra fields so money, parcels or contacts can never be shown", () => {
    const bad = ok();
    expect(isAttention({ ...bad, items: [{ ...bad.items[0], balance: "10" }] })).toBe(false);
    expect(isAttention({ ...bad, revenue: 1 })).toBe(false);
  });
  test("rejects malformed rows, ids, reasons and counts", () => {
    const bad = ok();
    expect(isAttention({ ...bad, items: [{ ...bad.items[0], companyId: "acme" }] })).toBe(false);
    expect(isAttention({ ...bad, items: [{ ...bad.items[0], reasons: ["UNPAID"] }] })).toBe(false);
    expect(isAttention({ ...bad, items: [{ ...bad.items[0], reasons: [] }] })).toBe(false);
    expect(isAttention({ ...bad, items: [{ ...bad.items[0], nearLimit: ["cod"] }] })).toBe(false);
    expect(isAttention({ ...bad, items: [{ ...bad.items[0], endsOn: "tomorrow" }] })).toBe(false);
    expect(isAttention({ ...bad, counts: { ...bad.counts, GRACE: -1 } })).toBe(false);
    expect(isAttention({ ...bad, total: 1.5 })).toBe(false);
    expect(isAttention({ ...bad, expiryDays: 0 })).toBe(false);
    expect(isAttention(null)).toBe(false);
    expect(isAttention({})).toBe(false);
  });
  test("every row links to the company details page, on the tab that explains the reason", () => {
    const [first, second] = ok().items;
    expect(attentionHref(first!)).toBe(`/platform/companies/${id}?tab=subscription`);
    expect(attentionHref(second!)).toBe(`/platform/companies/30000000-0000-4000-8000-000000000002?tab=usage`);
    expect(attentionHref({ ...first!, reasons: ["PENDING_APPROVAL"] })).toBe(`/platform/companies/${id}`);
    expect(attentionHref({ ...first!, reasons: ["EXPIRING_SOON"] })).toBe(`/platform/companies/${id}?tab=subscription`);
  });
  test("has English and Arabic copy for every reason and limit", () => {
    for (const reason of ATTENTION_REASONS) {
      const [en, ar] = attentionReasonCopy[reason];
      expect(en && ar).toBeTruthy();
      expect(`${en} ${ar}`).not.toMatch(/[A-Z]{2,}_[A-Z]/);
    }
    for (const [en, ar] of Object.values(limitKeyCopy)) expect(en && ar).toBeTruthy();
  });
});

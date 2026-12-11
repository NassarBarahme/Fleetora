import { expect, test } from "@playwright/test";
import { describeHistory } from "@/features/operations/parcel-history";
import { operationEndpoint, parseData, readHistoryEvent, writeFields, type HistoryEvent } from "@/features/operations/operations-contract";
import { translate } from "@/lib/i18n";
import {
  awaitingNoteAfter,
  canOverrideCustody,
  custodyBadge,
  overrideReasonState,
  readCustody,
  OVERRIDE_REASON_MAX,
  type CustodyInfo,
} from "./custody-model";

const parcelId = "20000000-0000-4000-8000-000000000001";
const info = (state: CustodyInfo["state"], extra: Partial<CustodyInfo> = {}): CustodyInfo => ({ state, requireCustodyBeforeStart: true, override: null, ...extra });

test("OD-234 readCustody: absent is null, a valid value is read, anything malformed is invalid", () => {
  expect(readCustody(undefined)).toBeNull();
  expect(readCustody({ state: "AWAITING_DRIVER", requireCustodyBeforeStart: true, override: null })).toEqual(info("AWAITING_DRIVER"));
  const override = { reason: "Phone lost", actor: { name: "Admin", role: "COMPANY_ADMIN" }, occurredAt: "2026-12-11T10:00:00Z" };
  expect(readCustody({ state: "OVERRIDDEN_BY_ADMIN", requireCustodyBeforeStart: false, override })).toEqual({ state: "OVERRIDDEN_BY_ADMIN", requireCustodyBeforeStart: false, override });
  for (const bad of [null, "AWAITING_DRIVER", { state: "HELD", requireCustodyBeforeStart: true, override: null }, { state: "AWAITING_DRIVER", override: null }, { state: "OVERRIDDEN_BY_ADMIN", requireCustodyBeforeStart: true, override: { reason: 5, actor: null, occurredAt: "x" } }])
    expect(readCustody(bad), JSON.stringify(bad)).toBe("invalid");
});

test("OD-234 the badge: icon and text per state, nothing when custody is not applicable", () => {
  expect(custodyBadge(null)).toBeNull();
  expect(custodyBadge(info("NOT_APPLICABLE"))).toBeNull();
  expect(custodyBadge(info("AWAITING_DRIVER"))).toEqual({ state: "AWAITING_DRIVER", icon: "clock", tone: "warning" });
  expect(custodyBadge(info("CONFIRMED_BY_DRIVER"))).toEqual({ state: "CONFIRMED_BY_DRIVER", icon: "check", tone: "success" });
  expect(custodyBadge(info("OVERRIDDEN_BY_ADMIN"))).toEqual({ state: "OVERRIDDEN_BY_ADMIN", icon: "shield", tone: "info" });
  for (const state of ["AWAITING_DRIVER", "CONFIRMED_BY_DRIVER", "OVERRIDDEN_BY_ADMIN"] as const) {
    expect(translate("ar", `custody.state.${state}`)).not.toBe(`custody.state.${state}`);
    expect(translate("en", `custody.state.${state}`)).not.toBe(`custody.state.${state}`);
  }
  expect(translate("ar", "custody.state.AWAITING_DRIVER")).toBe("بانتظار تأكيد السائق");
  expect(translate("ar", "custody.state.CONFIRMED_BY_DRIVER")).toBe("أكّد السائق الاستلام");
  expect(translate("ar", "custody.state.OVERRIDDEN_BY_ADMIN")).toBe("تجاوز من المدير");
});

test("OD-234 the override action: COMPANY_ADMIN only, and only while the parcel waits for its driver", () => {
  expect(canOverrideCustody(info("AWAITING_DRIVER"), "COMPANY_ADMIN")).toBe(true);
  for (const role of ["OPERATIONS", "WAREHOUSE", "ACCOUNTANT"]) expect(canOverrideCustody(info("AWAITING_DRIVER"), role), role).toBe(false);
  for (const state of ["NOT_APPLICABLE", "CONFIRMED_BY_DRIVER", "OVERRIDDEN_BY_ADMIN"] as const) expect(canOverrideCustody(info(state), "COMPANY_ADMIN"), state).toBe(false);
  expect(canOverrideCustody(null, "COMPANY_ADMIN")).toBe(false);
});

test("OD-231 the override reason: 1..500 characters after trimming, with a live count", () => {
  expect(overrideReasonState("")).toEqual({ length: 0, valid: false });
  expect(overrideReasonState("   ")).toEqual({ length: 3, valid: false });
  expect(overrideReasonState("Phone lost")).toEqual({ length: 10, valid: true });
  expect(overrideReasonState("x".repeat(OVERRIDE_REASON_MAX)).valid).toBe(true);
  expect(overrideReasonState("x".repeat(OVERRIDE_REASON_MAX + 1)).valid).toBe(false);
  expect(OVERRIDE_REASON_MAX).toBe(500);
});

test("OD-234 the override operation goes to the custody-override endpoint with revision and reason only", () => {
  const operation = { resource: "parcels" as const, id: parcelId, action: "custody-override" as const, input: { revision: 3, reason: "Phone lost", custody: "DRIVER", note: "x" } };
  expect(operationEndpoint(operation)).toBe(`parcels/${parcelId}/custody-override`);
  expect(writeFields(operation)).toEqual({ revision: 3, reason: "Phone lost" });
  expect(operationEndpoint({ ...operation, id: undefined })).toBeNull();
});

test("B3: the awaiting note follows a move to the driver only when the switch is on and the parcel waits", () => {
  const location = { action: "location", input: { custody: "DRIVER" } };
  expect(awaitingNoteAfter(location, info("AWAITING_DRIVER"))).toBe(true);
  expect(awaitingNoteAfter({ action: "assignment", input: {} }, info("AWAITING_DRIVER"))).toBe(true);
  expect(awaitingNoteAfter({ action: "location", input: { custody: "WAREHOUSE" } }, info("AWAITING_DRIVER"))).toBe(false);
  expect(awaitingNoteAfter(location, info("AWAITING_DRIVER", { requireCustodyBeforeStart: false }))).toBe(false);
  expect(awaitingNoteAfter(location, info("CONFIRMED_BY_DRIVER"))).toBe(false);
  expect(awaitingNoteAfter(location, null)).toBe(false);
  expect(awaitingNoteAfter(null, info("AWAITING_DRIVER"))).toBe(false);
});

const historyItem = (extra: Record<string, unknown>) => ({
  id: "30000000-0000-4000-8000-000000000001", event: "CUSTODY_RECORDED", occurredAt: "2026-12-11T10:00:00Z", fromStatus: "ASSIGNED", toStatus: "ASSIGNED",
  custody: "DRIVER", locationLabel: null, actor: { name: "Fixture Admin", role: "COMPANY_ADMIN" }, oldWorkerName: null, newWorkerName: null,
  reason: null, note: null, changes: [], ...extra,
});

test("OD-234 history: the source is read; driver confirmations and overrides have their own sentences, the reason is shown", () => {
  const legacy = readHistoryEvent(historyItem({}));
  expect(legacy?.source).toBeNull();
  const override = readHistoryEvent(historyItem({ source: "ADMIN_OVERRIDE", note: "Phone lost at the dock" })) as HistoryEvent;
  expect(override.source).toBe("ADMIN_OVERRIDE");
  const line = describeHistory(override, "ar", "ILS");
  expect(line.sentence).toContain("تأكيد العهدة بتجاوز");
  expect(line.details).toEqual(["السبب: Phone lost at the dock"]);
  const confirmed = readHistoryEvent(historyItem({ event: "PHYSICAL_RECEIPT_CONFIRMED", source: "MANUAL", actor: { name: "Driver One", role: "DRIVER" } })) as HistoryEvent;
  expect(describeHistory(confirmed, "en", "ILS").sentence).toContain("The driver confirmed receipt in the app");
  // A warehouse receipt from a merchant pickup (no source) keeps its old sentence.
  const pickup = readHistoryEvent(historyItem({ event: "PHYSICAL_RECEIPT_CONFIRMED", custody: "WAREHOUSE" })) as HistoryEvent;
  expect(describeHistory(pickup, "en", "ILS").sentence).toContain("Physical receipt confirmed by");
  expect(readHistoryEvent(historyItem({ source: 7 }))).toBeNull();
});

const parcelBody = (custody?: unknown) => ({
  companyId: "10000000-0000-4000-8000-000000000001",
  ...(custody === undefined ? {} : { custody }),
  parcel: { id: parcelId, destination: "Area, Ramallah", status: "ASSIGNED", custody: "DRIVER", revision: 2, currency: "ILS", codAmount: "0.00", deliveryFee: "0.00", returnFee: "0.00", serviceFee: "0.00", expectedCustomerTotal: "0.00" },
  responsibleActor: null, merchant: null, worker: null, collection: null, returnRecord: null,
  events: [], attempts: [], allowedTransitions: [],
  actions: { transitions: [], assign: false, startReturn: false, advanceReturn: false },
  deliveryRequiresCollection: false,
});

test("OD-234 parcel details: custody is parsed when present, null when absent, and a malformed one rejects the response", () => {
  const operation = { resource: "parcels" as const, id: parcelId };
  const companyId = "10000000-0000-4000-8000-000000000001";
  const absent = parseData(operation, parcelBody(), companyId);
  const present = parseData(operation, parcelBody({ state: "AWAITING_DRIVER", requireCustodyBeforeStart: true, override: null }), companyId);
  if (absent?.kind !== "parcel" || present?.kind !== "parcel") throw new Error(`parcel not parsed: ${JSON.stringify(absent)}`);
  expect(absent.custody).toBeNull();
  expect(present.custody).toEqual(info("AWAITING_DRIVER"));
  expect(parseData(operation, parcelBody({ state: "WRONG" }), companyId)).toBeNull();
});

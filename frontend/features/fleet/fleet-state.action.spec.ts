import { test, expect } from "@playwright/test";
import { countDriverLocationStates, FleetReconciler, isDriverOnline, parseHeadquartersEvent, parseSnapshot, parseTrackingEvent, validHeadquartersInput } from "./fleet-state";
import type { FleetDriver, FleetSnapshot, Headquarters } from "./fleet.types";

const now = Date.parse("2026-10-17T10:00:00.000Z");
const location = { latitude: 31.5, longitude: 35.1, capturedAt: new Date(now - 10_000).toISOString(), receivedAt: new Date(now - 5000).toISOString(), accuracy: null, speed: 0, heading: null };
const driver: FleetDriver = { id: "driver-a", name: "Driver", phone: "+97012345678", vehicle: null,
  tracking: { revision: 1, sharing: true, sharingStartedAt: new Date(now - 30_000).toISOString(), location } };
const headquarters: Headquarters = { latitude: 31, longitude: 35, address: null, locality: null, street: null, landmark: null, revision: 1, updatedAt: new Date(now).toISOString() };
function snapshot(): FleetSnapshot {
  return { companyId: "company-a", serverTime: new Date(now).toISOString(), freshnessSeconds: 60, headquarters, drivers: [structuredClone(driver)] };
}
test("allowlists the full wire projection without authentication fields", () => {
  const input = { ...snapshot(), secret: "private", drivers: [{ ...driver, passwordHash: "private", tracking: { ...driver.tracking, sessionId: "private" } }] };
  expect(parseSnapshot(input, "company-a")).toEqual(snapshot());
  expect(JSON.stringify(parseSnapshot(input, "company-a"))).not.toContain("private");
});
test("rejects malformed and cross-company snapshots", () => {
  expect(parseSnapshot(snapshot(), "company-b")).toBeNull();
  expect(parseSnapshot({ ...snapshot(), drivers: [driver, driver] }, "company-a")).toBeNull();
  expect(parseSnapshot({ ...snapshot(), headquarters: { ...headquarters, latitude: 91 } }, "company-a")).toBeNull();
  expect(parseSnapshot({ ...snapshot(), drivers: [{ ...driver, tracking: { ...driver.tracking, location: { ...location, latitude: "31" } } }] }, "company-a")).toBeNull();
});
test("requires actual sharing, a new-session point, and both fresh timestamps", () => {
  expect(isDriverOnline(driver, now, 60)).toBe(true);
  expect(isDriverOnline(driver, now + 50_000, 60)).toBe(true);
  expect(isDriverOnline(driver, now + 50_001, 60)).toBe(false);
  expect(isDriverOnline(driver, now + 61_000, 60)).toBe(false);
  expect(isDriverOnline({ ...driver, tracking: { ...driver.tracking, sharing: false } }, now, 60)).toBe(false);
  expect(isDriverOnline({ ...driver, tracking: { ...driver.tracking, sharingStartedAt: new Date(now).toISOString() } }, now, 60)).toBe(false);
  for (const field of ["capturedAt", "receivedAt"] as const) {
    expect(isDriverOnline({ ...driver, tracking: { ...driver.tracking, location: { ...location, [field]: new Date(now - 61_000).toISOString() } } }, now, 60)).toBe(false);
  }
});

test("keeps drivers without an accepted location separate from offline drivers", () => {
  const registered: FleetDriver = { ...driver, id: "registered", tracking: { revision: 0, sharing: false, sharingStartedAt: null, location: null } };
  const waitingForFirstPoint: FleetDriver = { ...driver, id: "waiting", tracking: { ...driver.tracking, location: null } };
  const stoppedWithoutPoint: FleetDriver = { ...waitingForFirstPoint, id: "stopped-without-point", tracking: { ...waitingForFirstPoint.tracking, sharing: false } };

  expect(countDriverLocationStates([registered, waitingForFirstPoint, stoppedWithoutPoint], now, 60)).toEqual({ online: 0, offline: 0, noLocation: 3 });
});

test("counts only retained stale or stopped locations as offline", () => {
  const stopped: FleetDriver = { ...driver, id: "stopped", tracking: { ...driver.tracking, sharing: false } };
  const stale: FleetDriver = { ...driver, id: "stale", tracking: { ...driver.tracking, sharingStartedAt: new Date(now - 120_000).toISOString(), location: { ...location, capturedAt: new Date(now - 61_000).toISOString() } } };
  const previousSession: FleetDriver = { ...driver, id: "previous-session", tracking: { ...driver.tracking, sharingStartedAt: new Date(now).toISOString() } };
  const noLocation: FleetDriver = { ...driver, id: "no-location", tracking: { revision: 0, sharing: false, sharingStartedAt: null, location: null } };

  expect(countDriverLocationStates([driver, stopped, stale, previousSession, noLocation], now, 60)).toEqual({ online: 1, offline: 3, noLocation: 1 });
  expect(countDriverLocationStates([], now, 60)).toEqual({ online: 0, offline: 0, noLocation: 0 });
});

test("location-state counts preserve both clock boundaries and the snapshot freshness window", () => {
  const started = new Date(now - 120_000).toISOString();
  const capturedAtBoundary: FleetDriver = { ...driver, tracking: { ...driver.tracking, sharingStartedAt: started, location: { ...location, capturedAt: new Date(now - 45_000).toISOString() } } };
  const receivedAtBoundary: FleetDriver = { ...driver, tracking: { ...driver.tracking, sharingStartedAt: started, location: { ...location, receivedAt: new Date(now - 45_000).toISOString() } } };

  expect(countDriverLocationStates([capturedAtBoundary, receivedAtBoundary], now, 45)).toEqual({ online: 2, offline: 0, noLocation: 0 });
  expect(countDriverLocationStates([capturedAtBoundary, receivedAtBoundary], now + 1, 45)).toEqual({ online: 0, offline: 2, noLocation: 0 });
  expect(countDriverLocationStates([capturedAtBoundary, receivedAtBoundary], now + 1, 60)).toEqual({ online: 2, offline: 0, noLocation: 0 });
});
test("buffers events during the initial snapshot and retains newer revisions", () => {
  const state = new FleetReconciler("company-a");
  const tracking = { ...driver.tracking, revision: 3, location: { ...location, latitude: 32 } };
  state.acceptTrackingEvent({ companyId: "company-a", driverId: driver.id, serverTime: new Date(now).toISOString(), tracking });
  state.acceptHeadquartersEvent({ companyId: "company-a", headquarters: { ...headquarters, revision: 4, address: "New office" } });
  const result = state.acceptSnapshot(snapshot());
  expect(result?.drivers[0].tracking).toEqual(tracking);
  expect(result?.headquarters?.revision).toBe(4);
  state.acceptSnapshot(snapshot());
  expect(state.snapshot?.drivers[0].tracking.revision).toBe(3);
});
test("deduplicates equal and older events without rolling back status", () => {
  const state = new FleetReconciler("company-a");
  state.acceptSnapshot(snapshot());
  const event = { companyId: "company-a", driverId: driver.id, serverTime: new Date(now).toISOString(), tracking: { ...driver.tracking, revision: 5, sharing: false } };
  state.acceptTrackingEvent(event);
  state.acceptTrackingEvent({ ...event, tracking: { ...driver.tracking, revision: 5 } });
  state.acceptTrackingEvent({ ...event, tracking: { ...driver.tracking, revision: 4 } });
  expect(state.snapshot?.drivers[0].tracking.sharing).toBe(false);
});
test("tenant-scoped state rejects late old-company snapshots and events", () => {
  const state = new FleetReconciler("company-b");
  expect(state.acceptSnapshot(snapshot())).toBeNull();
  expect(state.acceptTrackingEvent({ companyId: "company-a", driverId: driver.id, serverTime: new Date(now).toISOString(), tracking: driver.tracking })).toBeNull();
  expect(state.acceptHeadquartersEvent({ companyId: "company-a", headquarters })).toBeNull();
});
test("refreshed roster removes deleted drivers while reconciling retained tracking", () => {
  const state = new FleetReconciler("company-a");
  state.acceptSnapshot(snapshot());
  state.acceptSnapshot({ ...snapshot(), drivers: [] });
  expect(state.snapshot?.drivers).toEqual([]);
});
test("validates realtime payloads and headquarters writes at the boundary", () => {
  const event = { companyId: "company-a", driverId: driver.id, serverTime: new Date(now).toISOString(), tracking: driver.tracking };
  expect(parseTrackingEvent(event, "company-a")).toEqual(event);
  expect(parseTrackingEvent(event, "company-b")).toBeNull();
  expect(parseTrackingEvent({ ...event, tracking: { ...driver.tracking, revision: -1 } }, "company-a")).toBeNull();
  expect(parseHeadquartersEvent({ companyId: "company-a", headquarters }, "company-b")).toBeNull();
  expect(validHeadquartersInput({ latitude: 31, longitude: 35, address: null, locality: null, street: null, landmark: null, expectedRevision: 0 })).toBe(true);
  expect(validHeadquartersInput({ latitude: 31, longitude: 181, address: null, locality: null, street: null, landmark: null, expectedRevision: 0 })).toBe(false);
  expect(validHeadquartersInput({ latitude: 31.12345678, longitude: 35, address: null, locality: null, street: null, landmark: null, expectedRevision: 0 })).toBe(false);
  expect(validHeadquartersInput({ latitude: 31, longitude: 35, address: "a".repeat(301), locality: null, street: null, landmark: null, expectedRevision: 0 })).toBe(false);
  const address = { address: null, locality: "Ramallah", street: "Al-Irsal Street", landmark: "Opposite the municipality" };
  expect(validHeadquartersInput({ latitude: 31.902345, longitude: 35.206789, ...address, expectedRevision: 0 })).toBe(true);
  expect(validHeadquartersInput({ latitude: 31, longitude: 35, ...address, locality: "a".repeat(121), expectedRevision: 0 })).toBe(false);
  expect(validHeadquartersInput({ latitude: 31, longitude: 35, ...address, street: "a".repeat(201), expectedRevision: 0 })).toBe(false);
  expect(validHeadquartersInput({ latitude: 31, longitude: 35, ...address, landmark: 7, expectedRevision: 0 })).toBe(false);
  const saved = { latitude: 31.9, longitude: 35.2, address: null, revision: 2, updatedAt: "2026-11-28T10:00:00.000Z" };
  expect(parseHeadquartersEvent({ companyId: "company-a", headquarters: { ...saved, locality: "Ramallah", street: null, landmark: "Near the clock tower" } }, "company-a")?.headquarters)
    .toEqual({ ...saved, locality: "Ramallah", street: null, landmark: "Near the clock tower" });
  // A backend without the address parts still parses, with the parts absent.
  expect(parseHeadquartersEvent({ companyId: "company-a", headquarters: saved }, "company-a")?.headquarters).toEqual({ ...saved, locality: null, street: null, landmark: null });
  expect(parseHeadquartersEvent({ companyId: "company-a", headquarters: { ...saved, locality: 5 } }, "company-a")).toBeNull();
});

test("Driver API PR-4: a fresh point from /driver/location is Online for 45 s, then Offline (fake clock)", () => {
  // Shape produced by GET /fleet/locations and fleet:location-updated after POST /driver/location.
  const started = Date.parse("2026-12-08T10:00:00.000Z");
  const received = started + 1_200;
  const tracking = { revision: 2, sharing: true, sharingStartedAt: new Date(started).toISOString(),
    location: { latitude: 31.9, longitude: 35.2, capturedAt: new Date(received - 200).toISOString(), receivedAt: new Date(received).toISOString(), accuracy: 8, speed: 4, heading: 90 } };
  const wire = { companyId: "company-a", serverTime: new Date(received).toISOString(), freshnessSeconds: 45, headquarters: null,
    drivers: [{ id: "driver-a", name: "Driver", phone: "+970599000001", vehicle: null, tracking }] };
  const parsed = parseSnapshot(wire, "company-a");
  expect(parsed).not.toBeNull();
  const [row] = parsed!.drivers;
  expect(isDriverOnline(row, received, parsed!.freshnessSeconds)).toBe(true);
  expect(isDriverOnline(row, received - 200 + 45_000, parsed!.freshnessSeconds)).toBe(true);
  expect(isDriverOnline(row, received - 200 + 45_001, parsed!.freshnessSeconds)).toBe(false);
  expect(countDriverLocationStates(parsed!.drivers, received + 60_000, 45)).toEqual({ online: 0, offline: 1, noLocation: 0 });
  const event = parseTrackingEvent({ companyId: "company-a", driverId: "driver-a", serverTime: wire.serverTime, tracking }, "company-a");
  expect(event?.tracking).toEqual(row.tracking);
  // Stop keeps the last point but the driver is Offline at once.
  expect(isDriverOnline({ ...row, tracking: { ...row.tracking, sharing: false, revision: 3 } }, received, 45)).toBe(false);
});

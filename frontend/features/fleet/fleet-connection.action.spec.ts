import { expect, test } from "@playwright/test";
import {
  POLL_CONNECTED_MS, POLL_DISCONNECTED_MS, PollScheduler, RELATIVE_TICK_MS, SnapshotGate,
  driverLocationText, liveChip, liveMode, markerKind, pollDelay, reconnectDelay,
} from "./fleet-connection";
import type { FleetDriver } from "./fleet.types";

const now = Date.parse("2026-12-10T12:00:00.000Z");
const iso = (offset: number) => new Date(now + offset).toISOString();
function driver(tracking: Partial<FleetDriver["tracking"]> & { location?: FleetDriver["tracking"]["location"] }): FleetDriver {
  return { id: "d1", name: "Driver", phone: "", vehicle: null, tracking: {
    revision: 1, sharing: true, sharingStartedAt: iso(-600_000), location: null, ...tracking,
  } };
}
const at = (offset: number) => ({ latitude: 32.22, longitude: 35.25, capturedAt: iso(offset), receivedAt: iso(offset), accuracy: 8, speed: 0, heading: null });

test.describe("reconnect backoff", () => {
  test("doubles from 1 s and caps at 30 s (full step with the highest jitter)", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 12].map(failures => reconnectDelay(failures, () => 1)))
      .toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
  });
  test("jitter stays between half the step and the step, never under 1 s", () => {
    expect([1, 2, 3, 6].map(failures => reconnectDelay(failures, () => 0))).toEqual([1_000, 1_000, 2_000, 15_000]);
    for (let failures = 1; failures <= 10; failures += 1) {
      const delay = reconnectDelay(failures, () => 0.5);
      expect(delay).toBeGreaterThanOrEqual(1_000);
      expect(delay).toBeLessThanOrEqual(30_000);
    }
  });
  test("resets: after a successful connection the next failure waits 1 s again", () => {
    expect(reconnectDelay(1, () => 1)).toBe(1_000);
  });
});

test.describe("connection modes and polling", () => {
  test("connected, then reconnecting, then fallback polling", () => {
    expect(liveMode({ connection: "connected", failures: 0, lastUpdateAt: now, now })).toBe("connected");
    expect(liveMode({ connection: "connecting", failures: 0, lastUpdateAt: null, now })).toBe("reconnecting");
    expect(liveMode({ connection: "reconnecting", failures: 1, lastUpdateAt: now, now })).toBe("reconnecting");
    expect(liveMode({ connection: "reconnecting", failures: 3, lastUpdateAt: now - 5_000, now })).toBe("polling");
    expect(liveMode({ connection: "disconnected", failures: 9, lastUpdateAt: now - 10_000, now })).toBe("polling");
  });
  test("only a stream that is down and a snapshot that is old is 'offline'", () => {
    expect(liveMode({ connection: "disconnected", failures: 9, lastUpdateAt: now - 60_000, now })).toBe("offline");
    expect(liveMode({ connection: "disconnected", failures: 9, lastUpdateAt: null, now })).toBe("offline");
    expect(liveMode({ connection: "connected", failures: 0, lastUpdateAt: now - 600_000, now })).toBe("connected");
  });
  test("poll every 15 s while the stream is down, reconcile every 60 s while it is up", () => {
    expect(POLL_DISCONNECTED_MS).toBe(15_000);
    expect(POLL_CONNECTED_MS).toBe(60_000);
    expect(pollDelay("connected")).toBe(60_000);
    for (const mode of ["reconnecting", "polling", "offline"] as const) expect(pollDelay(mode)).toBe(15_000);
  });
  test("relative labels recompute on a 15 s client tick", () => {
    expect(RELATIVE_TICK_MS).toBe(15_000);
  });
});

test.describe("stale responses", () => {
  test("a response from an older request or with an older server time is ignored", () => {
    const gate = new SnapshotGate();
    const first = gate.begin();
    const second = gate.begin();
    expect(gate.accept(second, iso(0))).toBe(true);
    expect(gate.accept(first, iso(-1_000))).toBe(false);
    const third = gate.begin();
    expect(gate.accept(third, iso(-5_000))).toBe(false);
    const fourth = gate.begin();
    expect(gate.accept(fourth, iso(15_000))).toBe(true);
  });
});

test.describe("connection chip", () => {
  test("labels and tones in Arabic and English, never red while polling keeps it fresh", () => {
    expect(liveChip("connected", now, "ar")).toMatchObject({ tone: "success", label: "مباشر" });
    expect(liveChip("connected", now, "en")).toMatchObject({ tone: "success", label: "Live" });
    expect(liveChip("reconnecting", now, "ar")).toMatchObject({ tone: "warning", label: "جارٍ إعادة الاتصال…" });
    expect(liveChip("reconnecting", now, "en")).toMatchObject({ tone: "warning", label: "Reconnecting…" });
    expect(liveChip("polling", now, "ar")).toMatchObject({ tone: "neutral", label: "تحديث كل 15 ثانية" });
    expect(liveChip("polling", now, "en")).toMatchObject({ tone: "neutral", label: "Updating every 15 s" });
    expect(liveChip("offline", now - 60_000, "ar")).toMatchObject({ tone: "danger", label: "الاتصال منقطع" });
  });
  test("last update as hh:mm:ss in Asia/Hebron with Latin digits", () => {
    // 12:00:00Z is 14:00:00 in Asia/Hebron (winter, UTC+2).
    expect(liveChip("connected", now, "en").updated).toBe("Last update: 2:00:00 PM");
    expect(liveChip("polling", now + 5_000, "ar").updated).toBe("آخر تحديث: 2:00:05 م");
    expect(liveChip("reconnecting", null, "en").updated).toBeNull();
  });
});

test.describe("markers and list text (OD-44, OD-121)", () => {
  const freshness = 45;
  test("online: a fresh point of the active session, with live data", () => {
    const online = driver({ location: at(-5_000) });
    expect(markerKind(online, now, freshness, true)).toBe("online");
    expect(driverLocationText(online, now, freshness, true, "ar")).toBe("متصل الآن");
  });
  test("sharing but stale: a grey marker; the list says when the last location was", () => {
    const stale = driver({ location: at(-120_000) });
    expect(markerKind(stale, now, freshness, true)).toBe("stale");
    expect(driverLocationText(stale, now, freshness, true, "ar")).toBe("آخر موقع قبل دقيقتين");
    expect(driverLocationText(stale, now, freshness, true, "en")).toBe("Last location 2 minutes ago");
  });
  test("a fresh point is not 'online' when no data is coming in (stream down, polling stale)", () => {
    expect(markerKind(driver({ location: at(-5_000) }), now, freshness, false)).toBe("stale");
  });
  test("never shared or no point: no marker; the list says there is no location", () => {
    const never = driver({ sharing: false, sharingStartedAt: null, location: null });
    expect(markerKind(never, now, freshness, true)).toBe("none");
    expect(driverLocationText(never, now, freshness, true, "ar")).toBe("لا يوجد موقع");
    expect(driverLocationText(never, now, freshness, true, "en")).toBe("No location");
    expect(markerKind(driver({ location: null }), now, freshness, true)).toBe("none");
  });
  test("labels follow the clock: the same driver reads differently 15 s later, no request", () => {
    const stale = driver({ location: at(-110_000) });
    expect(driverLocationText(stale, now, freshness, true, "en")).toBe("Last location 1 minute ago");
    expect(driverLocationText(stale, now + RELATIVE_TICK_MS, freshness, true, "en")).toBe("Last location 2 minutes ago");
  });
});

test.describe("poll scheduler (fake timers)", () => {
  function fakeTimers() {
    const pending = new Map<number, { fn: () => void; ms: number }>();
    let next = 0;
    return {
      pending,
      api: {
        set: (fn: () => void, ms: number) => { next += 1; pending.set(next, { fn, ms }); return next; },
        clear: (handle: unknown) => { pending.delete(handle as number); },
      },
      fire() { const [[id, timer]] = [...pending]; pending.delete(id); timer.fn(); },
    };
  }
  test("one timer at a time: 15 s while down, 60 s while connected", () => {
    const timers = fakeTimers();
    let reads = 0;
    const poller = new PollScheduler(() => { reads += 1; }, timers.api);
    poller.schedule("polling");
    poller.schedule("reconnecting");
    expect([...timers.pending.values()].map(t => t.ms)).toEqual([15_000]);
    timers.fire();
    expect(reads).toBe(1);
    poller.schedule("connected");
    expect([...timers.pending.values()].map(t => t.ms)).toEqual([60_000]);
  });
  test("paused while the tab is hidden, stopped for good on unmount", () => {
    const timers = fakeTimers();
    const poller = new PollScheduler(() => {}, timers.api);
    poller.schedule("polling");
    poller.setHidden(true);
    expect(timers.pending.size).toBe(0);
    poller.schedule("polling");
    expect(timers.pending.size).toBe(0);
    poller.setHidden(false);
    poller.schedule("polling");
    expect(timers.pending.size).toBe(1);
    poller.stop();
    expect(timers.pending.size).toBe(0);
    poller.schedule("connected");
    expect(timers.pending.size).toBe(0);
  });
});

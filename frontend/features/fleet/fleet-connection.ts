import { translate, type Locale } from "@/lib/i18n";
import { BUSINESS_TIME_ZONE } from "@/lib/date-time";
import { relativeLocation } from "./fleet-display";
import { validMapCoordinate } from "./fleet-map-data";
import { isDriverOnline } from "./fleet-state";
import type { FleetConnection, FleetDriver } from "./fleet.types";

/**
 * Live map connection rules (OD-167). The Socket.IO stream is the fast path;
 * the REST snapshot keeps the map fresh whatever happens to the stream.
 */
export const RECONNECT_BASE_MS = 1_000;
export const RECONNECT_CAP_MS = 30_000;
/** Snapshot polls while the stream is down or reconnecting. */
export const POLL_DISCONNECTED_MS = 15_000;
/** A safety reconcile of the snapshot while the stream is up. */
export const POLL_CONNECTED_MS = 60_000;
/** Relative times ("2 minutes ago") recompute on this client tick, no request. */
export const RELATIVE_TICK_MS = 15_000;
/** Failed stream attempts before the chip says the map is polling. */
export const POLLING_AFTER_FAILURES = 2;
/** Data older than two missed polls (plus slack) is no longer kept fresh. */
export const FRESH_DATA_MS = 2 * POLL_DISCONNECTED_MS + 5_000;

/**
 * Exponential backoff with equal jitter: the step doubles from 1 s up to 30 s
 * and the wait is between half the step and the step, never under 1 s.
 * [failures] counts from 1 and resets to 0 after a successful connection.
 */
export function reconnectDelay(failures: number, random: () => number = Math.random): number {
  const step = Math.min(RECONNECT_BASE_MS * 2 ** Math.max(0, failures - 1), RECONNECT_CAP_MS);
  return Math.max(RECONNECT_BASE_MS, Math.round(step / 2 + random() * (step / 2)));
}

export type LiveMode = "connected" | "reconnecting" | "polling" | "offline";

/** What the chip shows: the stream, or the polling fallback, or nothing fresh. */
export function liveMode(input: { connection: FleetConnection; failures: number; lastUpdateAt: number | null; now: number }): LiveMode {
  if (input.connection === "connected") return "connected";
  const fresh = input.lastUpdateAt !== null && input.now - input.lastUpdateAt <= FRESH_DATA_MS;
  if (input.failures < POLLING_AFTER_FAILURES && input.connection !== "disconnected") return "reconnecting";
  return fresh ? "polling" : "offline";
}

export function pollDelay(mode: LiveMode): number {
  return mode === "connected" ? POLL_CONNECTED_MS : POLL_DISCONNECTED_MS;
}

/**
 * Ignores a snapshot response that is older than one already shown: an older
 * request finishing late, or an older server time.
 */
export class SnapshotGate {
  private issued = 0;
  private applied = 0;
  private serverTime = Number.NEGATIVE_INFINITY;
  begin(): number {
    this.issued += 1;
    return this.issued;
  }
  accept(ticket: number, serverTime: string): boolean {
    const time = Date.parse(serverTime);
    if (ticket < this.applied || !Number.isFinite(time) || time < this.serverTime) return false;
    this.applied = ticket;
    this.serverTime = time;
    return true;
  }
}

/** hh:mm:ss with Latin digits in the business time zone (OD-29). */
export function formatClockWithSeconds(value: number, locale: Locale): string {
  const parts = new Intl.DateTimeFormat("en-US-u-nu-latn", {
    hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true, timeZone: BUSINESS_TIME_ZONE,
  }).formatToParts(new Date(value));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value ?? "";
  const period = part("dayPeriod");
  return `${part("hour")}:${part("minute")}:${part("second")} ${locale === "ar" ? (period === "AM" ? "ص" : "م") : period}`;
}

export type ChipTone = "success" | "warning" | "neutral" | "danger";
export function liveChip(mode: LiveMode, lastUpdateAt: number | null, locale: Locale): { tone: ChipTone; label: string; updated: string | null } {
  const [tone, key] = ({
    connected: ["success", "Live"],
    reconnecting: ["warning", "Reconnecting…"],
    polling: ["neutral", "Updating every 15 s"],
    offline: ["danger", "Connection lost"],
  } as const)[mode];
  return {
    tone,
    label: translate(locale, key),
    updated: lastUpdateAt === null ? null : translate(locale, "Last update: {time}", { time: formatClockWithSeconds(lastUpdateAt, locale) }),
  };
}

export type MarkerKind = "online" | "stale" | "none";

/**
 * Online keeps the normal marker; any other driver with a real latest point
 * (OD-121) gets the grey one; no point, no marker. [live] is true while data
 * is arriving (stream connected or polling fresh): a healthy socket alone never
 * makes a driver online, and a stalled page never shows anyone online.
 */
export function markerKind(driver: FleetDriver, now: number, freshnessSeconds: number, live: boolean): MarkerKind {
  const location = driver.tracking.location;
  if (!location || !validMapCoordinate(location.latitude, location.longitude)) return "none";
  return live && isDriverOnline(driver, now, freshnessSeconds) ? "online" : "stale";
}

/** The driver list line and the grey marker's tooltip. */
export function driverLocationText(driver: FleetDriver, now: number, freshnessSeconds: number, live: boolean, locale: Locale): string {
  const kind = markerKind(driver, now, freshnessSeconds, live);
  if (kind === "none") return translate(locale, "No location");
  if (kind === "online") return translate(locale, "Online now");
  return translate(locale, "Last location {when}", { when: relativeLocation(driver.tracking.location!.receivedAt, now, locale) });
}

export type TimerApi = { set: (run: () => void, ms: number) => unknown; clear: (handle: unknown) => void };
const browserTimers: TimerApi = {
  set: (run, ms) => setTimeout(run, ms),
  clear: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * The snapshot poll timer (OD-167): one pending poll at most, its delay from
 * the mode, nothing while the tab is hidden, nothing after [stop].
 */
export class PollScheduler {
  private handle: unknown;
  private hidden = false;
  private stopped = false;
  constructor(private readonly read: () => void, private readonly timers: TimerApi = browserTimers) {}
  schedule(mode: LiveMode) {
    this.cancel();
    if (this.stopped || this.hidden) return;
    this.handle = this.timers.set(() => { this.handle = undefined; this.read(); }, pollDelay(mode));
  }
  setHidden(hidden: boolean) {
    this.hidden = hidden;
    if (hidden) this.cancel();
  }
  stop() {
    this.stopped = true;
    this.cancel();
  }
  private cancel() {
    if (this.handle !== undefined) this.timers.clear(this.handle);
    this.handle = undefined;
  }
}

"use client";
import { useCallback, useSyncExternalStore } from "react";

/**
 * OD-216: a logo changed in this tab is shown at once, everywhere the company logo appears,
 * without resetting the session. `base` is the version the session reported when the change
 * was made: once the session reports a different version, the session is newer and wins.
 */
export type LogoOverride = { companyId: string; base: number | null; version: number | null };

export function resolveLogoVersion(override: LogoOverride | null, companyId: string, session: number | null | undefined): number | null {
  const reported = session ?? null;
  return override && override.companyId === companyId && override.base === reported ? override.version : reported;
}

let override: LogoOverride | null = null;
const listeners = new Set<() => void>();

export function publishCompanyLogo(next: LogoOverride): void {
  override = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The version of the company logo to show, or null when the company has none. */
export function useCompanyLogoVersion(company: { id: string; logoVersion?: number | null } | null): number | null {
  const id = company?.id ?? "", session = company?.logoVersion;
  const snapshot = useCallback(() => resolveLogoVersion(override, id, session), [id, session]);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

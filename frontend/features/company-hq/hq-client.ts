"use client";
import { useCallback, useEffect, useState } from "react";
import { unstable_rethrow } from "next/navigation";
import type { SessionUser } from "@/lib/auth/session.types";
import { withSessionLock } from "@/lib/auth/session-lock";
import { trackingAction } from "@/features/fleet/fleet.action";
import type { FleetResult, Headquarters, HeadquartersInput } from "@/features/fleet/fleet.types";
import { staffRoles } from "@/features/staff/staff.types";

type Listener = (event: { companyId: string; headquarters: Headquarters }) => void;
const listeners = new Set<Listener>();

/** In-page notification so the header chip and settings card reflect a save made elsewhere. */
export function publishHeadquartersSaved(companyId: string, headquarters: Headquarters) {
  for (const listener of listeners) listener({ companyId, headquarters });
}
export function subscribeToHeadquarters(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const editorRequests = new Set<() => void>();
/** Asks a mounted settings card to open the editor; false when none is mounted. */
export function requestHeadquartersEditor(): boolean {
  for (const listener of editorRequests) listener();
  return editorRequests.size > 0;
}
export function onHeadquartersEditorRequest(listener: () => void): () => void {
  editorRequests.add(listener);
  return () => { editorRequests.delete(listener); };
}

export type HeadquartersState =
  | { status: "loading" }
  | { status: "ready"; headquarters: Headquarters | null }
  | { status: "error"; reason: "forbidden" | "unavailable" };

/**
 * HQ through the existing fleet server action. OD-38: every company staff role reads it;
 * only company admins save it. Other roles are refused by the server action and the
 * backend; the hook never asks for them.
 */
export function useCompanyHeadquarters(user: SessionUser) {
  const companyId = user.orgId;
  const inCompany = !!companyId && user.company?.id === companyId;
  const allowed = inCompany && staffRoles.some(role => role === user.role);
  const editable = inCompany && user.role === "COMPANY_ADMIN";
  const key = `${user.id}:${companyId}`;
  const [state, setState] = useState<{ key: string; value: HeadquartersState }>({ key, value: { status: "loading" } });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!allowed || !companyId) return;
    let active = true;
    const scope = { userId: user.id, companyId };
    void withSessionLock(() => trackingAction(scope, { kind: "headquarters" })).then(result => {
      if (!active) return;
      if (result.status === "headquarters") setState({ key, value: { status: "ready", headquarters: result.data.headquarters } });
      else setState({ key, value: { status: "error", reason: result.status === "forbidden" ? "forbidden" : "unavailable" } });
    }).catch((error: unknown) => {
      unstable_rethrow(error);
      if (active) setState({ key, value: { status: "error", reason: "unavailable" } });
    });
    const unsubscribe = subscribeToHeadquarters(event => {
      if (active && event.companyId === companyId) setState(previous => {
        const current = previous.key === key && previous.value.status === "ready" ? previous.value.headquarters : null;
        return current && current.revision > event.headquarters.revision ? previous : { key, value: { status: "ready", headquarters: event.headquarters } };
      });
    });
    return () => { active = false; unsubscribe(); };
  }, [allowed, companyId, key, user.id, attempt]);

  const save = useCallback(async (input: HeadquartersInput): Promise<FleetResult> => {
    if (!editable || !companyId) return { status: "forbidden" };
    try {
      const result = await withSessionLock(() => trackingAction({ userId: user.id, companyId }, { kind: "save-headquarters", input }));
      if (result.status === "headquarters" && result.data.headquarters) publishHeadquartersSaved(companyId, result.data.headquarters);
      else if (result.status === "uncertain") setAttempt(value => value + 1);
      return result;
    } catch (error) {
      unstable_rethrow(error);
      return { status: "uncertain" };
    }
  }, [editable, companyId, user.id]);

  const reload = useCallback(() => setAttempt(value => value + 1), []);
  const loadLatest = useCallback(() => readLatestHeadquarters(user), [user]);
  // Partition during render so another identity never sees the previous company's HQ.
  const value: HeadquartersState = !allowed ? { status: "error", reason: "forbidden" } : state.key === key ? state.value : { status: "loading" };
  return { state: value, save, reload, loadLatest, allowed, editable };
}

/**
 * Fresh read after a 409. The result is published so the header chip and settings card
 * show it too. undefined means the latest record could not be read.
 */
export async function readLatestHeadquarters(user: SessionUser): Promise<Headquarters | null | undefined> {
  const companyId = user.orgId;
  if (!staffRoles.some(role => role === user.role) || !companyId || user.company?.id !== companyId) return undefined;
  try {
    const result = await withSessionLock(() => trackingAction({ userId: user.id, companyId }, { kind: "headquarters" }));
    if (result.status !== "headquarters") return undefined;
    if (result.data.headquarters) publishHeadquartersSaved(companyId, result.data.headquarters);
    return result.data.headquarters;
  } catch (error) {
    unstable_rethrow(error);
    return undefined;
  }
}

export function conflictUnreadableMessage(locale: "ar" | "en"): string {
  return locale === "ar"
    ? "تغيّر المقر من جلسة أخرى، وتعذّر تحميل أحدث موقع. لن يُحفظ هذا التعديل؛ أغلق النافذة وأعد فتحها."
    : "Headquarters changed in another session and we couldn't load the latest location. This edit can't be saved; close the window and open it again.";
}

export function headquartersMessage(status: FleetResult["status"], locale: "ar" | "en"): string {
  const c = (en: string, ar: string) => (locale === "ar" ? ar : en);
  if (status === "conflict") return c("Headquarters changed in another session. The latest location is loaded; review it, then save.", "تغيّر المقر من جلسة أخرى. تم تحميل أحدث موقع؛ راجعه ثم احفظ.");
  if (status === "invalid") return c("Check the location and address fields, then try again.", "تحقّق من الموقع وحقول العنوان ثم حاول مرة أخرى.");
  if (status === "uncertain") return c("We couldn't confirm the save. Check the saved location before trying again.", "تعذّر تأكيد الحفظ. تحقّق من الموقع المحفوظ قبل المحاولة مرة أخرى.");
  if (status === "forbidden") return c("Only company administrators can change headquarters.", "يمكن لمديري الشركة فقط تغيير المقر.");
  return c("Couldn't save headquarters. Check your connection, then try again.", "تعذّر حفظ المقر. تحقّق من اتصالك ثم حاول مرة أخرى.");
}

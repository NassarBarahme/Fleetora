"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale } from "@/lib/i18n";
import { isPlatformMe, type PlatformMe } from "@/features/platform/platform-contract";
import { CompanyDialog } from "./company-dialog";
import { nameConfirmed } from "./typed-confirmation";
import { TypedNameField } from "./typed-name-field";
import { companyErrors } from "./company-copy";

export type CompanyTransition = "approve" | "reject" | "suspend" | "reactivate";
type Copy = [string, string];
/** Existing transition flows (OD-16/OD-55), unchanged in wording and behavior. */
export const transitionCopy: Record<CompanyTransition, { title: Copy; description: Copy; confirm: Copy; done: Copy }> = {
  approve: {
    title: ["Approve company", "الموافقة على الشركة"],
    description: ["The company and its administrators will be able to operate immediately.", "ستتمكن الشركة ومديروها من العمل فوراً."],
    confirm: ["Confirm approval", "تأكيد الموافقة"],
    done: ["Company approved. Its administrators can now use the workspace.", "تمت الموافقة على الشركة. يمكن لمديريها الآن استخدام مساحة العمل."],
  },
  reject: {
    title: ["Reject company", "رفض الشركة"],
    description: ["Explain what the company administrator needs to correct before resubmitting.", "وضّح ما يجب على مدير الشركة تصحيحه قبل إعادة التقديم."],
    confirm: ["Confirm reject", "تأكيد الرفض"],
    done: ["Registration rejected. The administrator can see your reason and resubmit.", "رُفض التسجيل. يمكن للمدير رؤية السبب وإعادة التقديم."],
  },
  suspend: {
    title: ["Suspend company", "إيقاف الشركة"],
    description: ["Access will be revoked immediately. Existing parcels and financial obligations will be preserved.", "سيُلغى الوصول فورًا مع الاحتفاظ بالطرود والالتزامات المالية الحالية."],
    confirm: ["Confirm suspend", "تأكيد الإيقاف"],
    done: ["Company suspended. Access stays blocked until it is reactivated.", "أُوقفت الشركة. يبقى الوصول محظوراً حتى إعادة تفعيلها."],
  },
  reactivate: {
    title: ["Reactivate company", "إعادة تفعيل الشركة"],
    description: ["Company access will be restored immediately.", "سيُستعاد وصول الشركة فوراً."],
    confirm: ["Confirm reactivation", "تأكيد إعادة التفعيل"],
    done: ["Company reactivated.", "أُعيد تفعيل الشركة."],
  },
};

/** Confirmation (and reason for reject/suspend) before a status transition; suspending also needs the company name typed. */
export function TransitionDialog({ action, busy, error, revision, companyName, onCancel, onConfirm }: {
  action: CompanyTransition | null; busy: boolean; error: string; revision: number; companyName: string;
  onCancel: () => void; onConfirm: (action: CompanyTransition, reason?: string) => void;
}) {
  const { locale } = useLocale(), c = (en: string, ar: string) => (locale === "ar" ? ar : en);
  return (
    <CompanyDialog title={action ? c(...transitionCopy[action].title) : ""} description={action ? c(...transitionCopy[action].description) : ""}
      busy={busy} open={!!action} onOpenChange={(open) => { if (!open && !busy) onCancel(); }}>
      {action && <TransitionForm key={`${action}:${revision}`} action={action} busy={busy} error={error} companyName={companyName} onCancel={onCancel} onConfirm={onConfirm} />}
    </CompanyDialog>
  );
}

function TransitionForm({ action, busy, error, companyName, onCancel, onConfirm }: {
  action: CompanyTransition; busy: boolean; error: string; companyName: string; onCancel: () => void; onConfirm: (action: CompanyTransition, reason?: string) => void;
}) {
  const { locale } = useLocale(), c = (en: string, ar: string) => (locale === "ar" ? ar : en);
  const needsReason = action === "reject" || action === "suspend";
  // Suspending revokes every session at once, so the owner types the company name first.
  const needsName = action === "suspend";
  const [typed, setTyped] = useState("");
  const confirmed = !needsName || nameConfirmed(typed, companyName);
  return (
    <form noValidate className="space-y-4" onSubmit={(event) => {
      event.preventDefault();
      if (!confirmed) return;
      const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
      if (needsReason && !reason) return;
      onConfirm(action, needsReason ? reason : undefined);
    }}>
      {needsReason && <div className="space-y-2">
        <Label htmlFor="company-reason">{c("Reason", "السبب")}</Label>
        <Input id="company-reason" name="reason" required maxLength={500} disabled={busy} />
      </div>}
      {needsName && <TypedNameField name={companyName} value={typed} onChange={setTyped} disabled={busy} />}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant={needsReason ? "danger" : "primary"} disabled={busy || !confirmed}>{c(...transitionCopy[action].confirm)}</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>{c("Cancel", "إلغاء")}</Button>
      </div>
      {error && <p role="alert">{c(...(companyErrors[error] ?? companyErrors.unavailable))}</p>}
    </form>
  );
}

/** The signed-in platform identity for the console shell. */
export function usePlatformIdentity(request: (input: Record<string, unknown>) => Promise<Record<string, unknown>>) {
  const [state, setState] = useState<{ identity: PlatformMe | null; error: string }>({ identity: null, error: "" });
  useEffect(() => {
    let current = true;
    void request({ action: "me" }).then((result) => {
      if (!current) return;
      setState(result.status === "ready" && isPlatformMe(result.data) ? { identity: result.data, error: "" } : { identity: null, error: String(result.status) });
    });
    return () => { current = false; };
  }, [request]);
  return state;
}

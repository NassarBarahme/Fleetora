"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { SessionGate } from "@/features/auth/session/session-gate";
import { CompanyDialog } from "@/features/companies/company-dialog";
import { useCompanyRequest } from "@/features/companies/company-client";
import { GraceSettingCard } from "./grace-setting-card";
import { PlatformShell } from "@/features/platform/platform-shell";
import { isPlatformMe, type PlatformMe } from "@/features/platform/platform-contract";
import { formatDate } from "@/lib/date-time";
import { useLocale } from "@/lib/i18n";
import {
  PLAN_DESCRIPTION_MAX,
  PLAN_FILTERS,
  PLAN_LIMIT_MAX,
  PLAN_LIMITS,
  PLAN_NAME_MAX,
  isPlanList,
  isPlanResult,
  type PlanFields,
  type PlanFilter,
  type PlanLimit,
  type PlatformPlan,
} from "./plan-contract";

type Copy = [string, string];
const statusCopy: Record<PlanFilter, Copy> = {
  ACTIVE: ["Active", "نشطة"],
  ARCHIVED: ["Archived", "مؤرشفة"],
  ALL: ["All statuses", "جميع الحالات"],
};
const limitCopy: Record<PlanLimit, { label: Copy; field: Copy }> = {
  maxDrivers: { label: ["Drivers", "السائقون"], field: ["Drivers limit", "حد السائقين"] },
  maxStaffUsers: { label: ["Staff users", "مستخدمو الفريق"], field: ["Staff users limit", "حد مستخدمي الفريق"] },
  maxMerchants: { label: ["Merchants", "التجار"], field: ["Merchants limit", "حد التجار"] },
  maxParcelsPerMonth: { label: ["Parcels per month", "الطرود شهريًا"], field: ["Parcels per month limit", "حد الطرود شهريًا"] },
};
const LIMITS = PLAN_LIMITS;
const planErrors: Record<string, Copy> = {
  forbidden: ["You don't have permission to manage plans.", "ليست لديك صلاحية لإدارة الباقات."],
  conflict: ["This plan changed. Refresh and try again.", "تغيّرت هذه الباقة. حدّث وحاول مجددًا."],
  "legacy-locked": ["The Legacy plan is locked and cannot be changed.", "الباقة القديمة مقفلة ولا يمكن تغييرها."],
  archived: ["Archived plans are read-only.", "الباقات المؤرشفة للقراءة فقط."],
  invalid: ["Check the plan fields and try again.", "تحقّق من حقول الباقة وحاول مجددًا."],
  "not-found": ["Plan not found. Refresh the list.", "الباقة غير موجودة. حدّث القائمة."],
  changed: ["Your session changed. Refresh before continuing.", "تغيّرت جلستك. حدّث الصفحة قبل المتابعة."],
  unavailable: ["Unable to reach the plans service. Try again.", "تعذّر الوصول إلى خدمة الباقات. حاول مجددًا."],
};
type Editor = { mode: "create" } | { mode: "edit"; plan: PlatformPlan };
type Notice = { kind: "created" } | { kind: "versioned"; version: number } | { kind: "archived" };

export function PlatformPlans() {
  const { locale } = useLocale();
  return (
    <SessionGate loginPath="/platform/login">
      {(user) =>
        user.role === "PLATFORM_ADMIN" ? (
          <Plans key={user.id} />
        ) : (
          <main className="p-8">
            <p role="alert">{locale === "ar" ? "يلزم حساب منصة Fleetora للوصول." : "Platform access required"}</p>
            <Link href="/app">{locale === "ar" ? "العودة إلى الشركة" : "Back to company"}</Link>
          </main>
        )
      }
    </SessionGate>
  );
}

function Plans() {
  const { locale } = useLocale(),
    ar = locale === "ar",
    c = (en: string, arabic: string) => (ar ? arabic : en),
    pick = ([en, arabic]: Copy) => (ar ? arabic : en),
    request = useCompanyRequest(true);
  const [identity, setIdentity] = useState<PlatformMe | null>(null),
    [identityError, setIdentityError] = useState(""),
    [status, setStatus] = useState<PlanFilter>("ACTIVE"),
    [reload, setReload] = useState(0),
    [list, setList] = useState<{ key: string; items: PlatformPlan[] | null; error: string } | null>(null),
    [editor, setEditor] = useState<Editor | null>(null),
    [archiving, setArchiving] = useState<PlatformPlan | null>(null),
    [busy, setBusy] = useState(false),
    [formError, setFormError] = useState(""),
    [pageError, setPageError] = useState(""),
    [notice, setNotice] = useState<Notice | null>(null);
  const lock = useRef(false);
  useEffect(() => {
    let current = true;
    void request({ action: "me" }).then((result) => {
      if (!current) return;
      if (result.status === "ready" && isPlatformMe(result.data)) setIdentity(result.data);
      else setIdentityError(String(result.status));
    });
    return () => { current = false; };
  }, [request]);
  const ready = identity !== null;
  const readKey = `${status}:${reload}`;
  useEffect(() => {
    if (!ready) return;
    let current = true;
    void request({ action: "plans", status }).then((result) => {
      if (!current) return;
      if (result.status === "ready" && isPlanList(result.data)) setList({ key: readKey, items: result.data.items, error: "" });
      else setList({ key: readKey, items: null, error: result.status === "ready" ? "unavailable" : String(result.status) });
    });
    return () => { current = false; };
  }, [request, ready, status, readKey]);
  const loaded = list?.key === readKey ? list : null;

  const mutate = useCallback(async (operation: Record<string, unknown>) => {
    if (lock.current) return null;
    lock.current = true;
    setBusy(true);
    try {
      const result = await request(operation);
      if (result.status === "ready" && isPlanResult(result.data)) return { plan: result.data.plan, error: "" };
      return { plan: null, error: result.status === "ready" ? "unavailable" : String(result.status) };
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }, [request]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor) return;
    setFormError("");
    const fields = readFields(new FormData(event.currentTarget));
    const result = await mutate(editor.mode === "create"
      ? { action: "createPlan", ...fields }
      : { action: "versionPlan", id: editor.plan.id, revision: editor.plan.revision, ...fields });
    if (!result) return;
    if (!result.plan) return setFormError(result.error);
    setEditor(null);
    setNotice(editor.mode === "create" ? { kind: "created" } : { kind: "versioned", version: result.plan.version });
    setReload((value) => value + 1);
  }
  async function archive() {
    if (!archiving) return;
    setPageError("");
    const result = await mutate({ action: "archivePlan", id: archiving.id, revision: archiving.revision });
    if (!result) return;
    setArchiving(null);
    if (!result.plan) return setPageError(result.error);
    setNotice({ kind: "archived" });
    setReload((value) => value + 1);
  }
  const openEditor = (next: Editor) => { setFormError(""); setNotice(null); setEditor(next); };
  const name = (plan: PlatformPlan) => (ar ? plan.nameAr : plan.nameEn);
  const noticeText = notice?.kind === "created" ? c("Plan created.", "أُنشئت الباقة.")
    : notice?.kind === "versioned" ? c(`Saved as version ${notice.version}.`, `حُفظت كإصدار ${notice.version}.`)
    : notice ? c("Plan archived.", "أُرشفت الباقة.") : "";

  return (
    <PlatformShell identity={identity}>
      <PageHeader as="h1" title={c("Plans", "الباقات")}
        hint={c("Platform subscription plans and their limits. Editing saves a new version.", "باقات اشتراك المنصة وحدودها. يحفظ التعديل إصدارًا جديدًا.")}
        primaryAction={ready ? <Button variant="primary" onClick={() => openEditor({ mode: "create" })}>{c("Create plan", "إنشاء باقة")}</Button> : undefined} />
      {identityError && <ErrorState title={pick(planErrors[identityError] ?? planErrors.unavailable)} />}
      {ready && (
        <div className="max-w-xs space-y-2">
          <Label htmlFor="plan-status">{c("Status", "الحالة")}</Label>
          <Select id="plan-status" className="h-10 w-full rounded-md border border-border bg-surface px-3" value={status}
            onChange={(event) => { const next = PLAN_FILTERS.find((filter) => filter === event.target.value); if (next) { setNotice(null); setStatus(next); } }}>
            {PLAN_FILTERS.map((filter) => <option key={filter} value={filter}>{pick(statusCopy[filter])}</option>)}
          </Select>
        </div>
      )}
      <div aria-live="polite">{noticeText && <p role="status" className="rounded-md border border-success-border bg-success-background p-3 text-sm">{noticeText}</p>}</div>
      {pageError && <p role="alert" className="rounded-md border border-danger-border p-3 text-sm text-danger-foreground">{pick(planErrors[pageError] ?? planErrors.unavailable)}</p>}
      {ready && !loaded && <LoadingState>{c("Loading plans…", "جارٍ تحميل الباقات…")}</LoadingState>}
      {loaded?.error && <ErrorState title={c("Plans could not be loaded", "تعذّر تحميل الباقات")} hint={pick(planErrors[loaded.error] ?? planErrors.unavailable)}
        action={<Button onClick={() => setReload((value) => value + 1)}>{c("Retry", "إعادة المحاولة")}</Button>} />}
      {loaded?.items && (loaded.items.length ? (
        <ul className="grid gap-4 lg:grid-cols-2">
          {loaded.items.map((plan) => (
            <li key={plan.id} className="min-w-0">
              <article aria-labelledby={`plan-${plan.id}`} className="h-full min-w-0 space-y-4 rounded-lg border bg-surface p-5 sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <h2 id={`plan-${plan.id}`} className="min-w-0 break-words text-lg font-semibold text-brand-navy">{name(plan)}</h2>
                  <StatusBadge value={plan.status}>{pick(statusCopy[plan.status])}</StatusBadge>
                </div>
                {(ar ? plan.descriptionAr : plan.descriptionEn) && <p className="break-words text-sm leading-6 text-muted-foreground">{ar ? plan.descriptionAr : plan.descriptionEn}</p>}
                <dl className="grid grid-cols-2 gap-3">
                  {LIMITS.map((limit) => (
                    <div key={limit} className="min-w-0">
                      <dt className="text-sm text-muted-foreground">{pick(limitCopy[limit].label)}</dt>
                      <dd className="font-medium tabular-nums">{plan[limit] === null ? c("Unlimited", "بلا حدود") : <bdi>{String(plan[limit])}</bdi>}</dd>
                    </div>
                  ))}
                </dl>
                <p className="text-sm text-muted-foreground">
                  {c("Version", "الإصدار")} <bdi className="tabular-nums">{plan.version}</bdi> · {c("Updated", "آخر تحديث")} <bdi>{formatDate(plan.updatedAt, locale)}</bdi>
                </p>
                {plan.legacy ? (
                  <p className="text-sm">{c("The Legacy plan is locked and cannot be edited or archived.", "الباقة القديمة مقفلة ولا يمكن تعديلها أو أرشفتها.")}</p>
                ) : plan.status === "ACTIVE" ? (
                  <div className="flex flex-wrap gap-3">
                    <Button variant="outline" disabled={busy} onClick={() => openEditor({ mode: "edit", plan })}>{c("Edit plan", "تعديل الباقة")}</Button>
                    <Button variant="outline" disabled={busy} onClick={() => { setNotice(null); setPageError(""); setArchiving(plan); }}>{c("Archive plan", "أرشفة الباقة")}</Button>
                  </div>
                ) : null}
              </article>
            </li>
          ))}
        </ul>
      ) : status === "ARCHIVED" ? (
        <EmptyState title={c("No archived plans.", "لا توجد باقات مؤرشفة.")} hint={c("Archived plans will appear here.", "ستظهر الباقات المؤرشفة هنا.")}
          action={<Button onClick={() => setStatus("ACTIVE")}>{c("Show active plans", "عرض الباقات النشطة")}</Button>} />
      ) : (
        <EmptyState title={c("No plans yet.", "لا توجد باقات بعد.")} hint={c("Create a plan to offer it to companies.", "أنشئ باقة لتقديمها للشركات.")}
          action={<Button onClick={() => openEditor({ mode: "create" })}>{c("Create a plan", "أنشئ باقة")}</Button>} />
      ))}
      {/* OD-96: platform-wide subscription settings live on the Plans page (no new navigation item). */}
      {ready && <GraceSettingCard />}
      <CompanyDialog
        title={editor?.mode === "edit" ? c("Edit plan", "تعديل الباقة") : c("Create plan", "إنشاء باقة")}
        description={editor?.mode === "edit"
          ? c(`Saving creates version ${editor.plan.version + 1}. Companies on earlier versions keep them.`, `يُنشئ الحفظ الإصدار ${editor.plan.version + 1}. تحتفظ الشركات المرتبطة بالإصدارات السابقة بها.`)
          : c("Enter the name in both languages. Leave a limit empty for unlimited.", "أدخل الاسم باللغتين. اترك الحد فارغًا ليكون بلا حدود.")}
        busy={busy} open={editor !== null} onOpenChange={(open) => { if (!open && !busy) setEditor(null); }}>
        {editor && (
          <form noValidate key={editor.mode === "edit" ? `${editor.plan.id}:${editor.plan.revision}` : "create"} onSubmit={save} className="space-y-4">
            <fieldset disabled={busy} className="space-y-4">
              <PlanTextField id="plan-name-ar" name="nameAr" dir="rtl" required max={PLAN_NAME_MAX} label={c("Name in Arabic", "الاسم بالعربية")} value={editor.mode === "edit" ? editor.plan.nameAr : ""} />
              <PlanTextField id="plan-name-en" name="nameEn" dir="ltr" required max={PLAN_NAME_MAX} label={c("Name in English", "الاسم بالإنجليزية")} value={editor.mode === "edit" ? editor.plan.nameEn : ""} />
              <PlanTextField id="plan-description-ar" name="descriptionAr" dir="rtl" max={PLAN_DESCRIPTION_MAX} label={c("Description in Arabic (optional)", "الوصف بالعربية (اختياري)")} value={editor.mode === "edit" ? editor.plan.descriptionAr ?? "" : ""} />
              <PlanTextField id="plan-description-en" name="descriptionEn" dir="ltr" max={PLAN_DESCRIPTION_MAX} label={c("Description in English (optional)", "الوصف بالإنجليزية (اختياري)")} value={editor.mode === "edit" ? editor.plan.descriptionEn ?? "" : ""} />
              <fieldset className="space-y-3">
                <legend className="font-medium">{c("Limits", "الحدود")}</legend>
                <p className="text-sm text-muted-foreground">{c("Leave a limit empty for unlimited.", "اترك الحد فارغًا ليكون بلا حدود.")}</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  {LIMITS.map((limit) => (
                    <div key={limit} className="space-y-2">
                      <Label htmlFor={`plan-${limit}`}>{pick(limitCopy[limit].field)}</Label>
                      <Input id={`plan-${limit}`} name={limit} type="number" inputMode="numeric" dir="ltr" min={0} max={PLAN_LIMIT_MAX} step={1}
                        defaultValue={editor.mode === "edit" && editor.plan[limit] !== null ? String(editor.plan[limit]) : ""} />
                    </div>
                  ))}
                </div>
              </fieldset>
              <Button type="submit" variant="primary">
                {busy ? c("Saving…", "جارٍ الحفظ…") : editor.mode === "edit" ? c("Save as new version", "حفظ كإصدار جديد") : c("Create the plan", "إنشاء الباقة")}
              </Button>
            </fieldset>
            {formError && <p role="alert" className="text-sm text-danger-foreground">{pick(planErrors[formError] ?? planErrors.unavailable)}</p>}
          </form>
        )}
      </CompanyDialog>
      <ConfirmDialog open={archiving !== null} pending={busy} title={c("Archive plan?", "أرشفة الباقة؟")}
        confirmLabel={c("Archive plan", "أرشفة الباقة")} cancelLabel={c("Cancel", "إلغاء")}
        onConfirm={() => void archive()} onClose={() => { if (!busy) setArchiving(null); }}>
        {archiving && c(
          `“${archiving.nameEn}” becomes read-only. Companies already on it keep it, and it can no longer be linked to new companies.`,
          `ستصبح «${archiving.nameAr}» للقراءة فقط. تحتفظ الشركات المرتبطة بها بها، ولا يمكن ربطها بشركات جديدة.`,
        )}
      </ConfirmDialog>
    </PlatformShell>
  );
}

function PlanTextField({ id, name, label, value, dir, required = false, max }: { id: string; name: string; label: string; value: string; dir: "rtl" | "ltr"; required?: boolean; max: number }) {
  const { locale } = useLocale();
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} name={name} dir={dir} defaultValue={value} required={required} maxLength={max}
        pattern={required ? ".*\\S.*" : undefined}
        title={required ? (locale === "ar" ? "أدخل اسمًا وليس مسافات فقط." : "Enter a name, not only spaces.") : undefined} />
    </div>
  );
}

/** OD-60: names trimmed, empty descriptions and limits sent as null (unlimited). */
function readFields(form: FormData): PlanFields {
  const text = (key: string) => String(form.get(key) ?? "").trim();
  const optional = (key: string) => text(key) || null;
  const limit = (key: PlanLimit) => (text(key) === "" ? null : Number(text(key)));
  return {
    nameAr: text("nameAr"),
    nameEn: text("nameEn"),
    descriptionAr: optional("descriptionAr"),
    descriptionEn: optional("descriptionEn"),
    maxDrivers: limit("maxDrivers"),
    maxStaffUsers: limit("maxStaffUsers"),
    maxMerchants: limit("maxMerchants"),
    maxParcelsPerMonth: limit("maxParcelsPerMonth"),
  };
}

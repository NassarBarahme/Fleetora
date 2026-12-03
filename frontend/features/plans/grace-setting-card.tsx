"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { useCompanyRequest } from "@/features/companies/company-client";
import { useLocale } from "@/lib/i18n";
import { GRACE_DAYS_MAX, isGraceDays, isGraceSetting, type GraceSetting } from "./plan-contract";

type Copy = [string, string];
const errors: Record<string, Copy> = {
  invalid: ["Enter whole days from 0 to 90.", "أدخل أيامًا كاملة من 0 إلى 90."],
  conflict: ["This setting changed. Refresh and try again.", "تغيّر هذا الإعداد. حدّث وحاول مجددًا."],
  forbidden: ["You don't have permission to change platform settings.", "ليست لديك صلاحية لتغيير إعدادات المنصة."],
  changed: ["Your session changed. Refresh before continuing.", "تغيّرت جلستك. حدّث الصفحة قبل المتابعة."],
  unavailable: ["Unable to reach the settings service. Try again.", "تعذّر الوصول إلى خدمة الإعدادات. حاول مجددًا."],
};

/** OD-95/OD-96: the platform grace length, SUPER_ADMIN only, with an optimistic revision. */
export function GraceSettingCard() {
  const { locale } = useLocale(),
    ar = locale === "ar",
    c = (en: string, arabic: string) => (ar ? arabic : en),
    pick = ([en, arabic]: Copy) => (ar ? arabic : en),
    request = useCompanyRequest(true);
  const [setting, setSetting] = useState<GraceSetting | null>(null),
    [value, setValue] = useState(""),
    [loadError, setLoadError] = useState(""),
    [reload, setReload] = useState(0),
    [error, setError] = useState(""),
    [saved, setSaved] = useState(false),
    [busy, setBusy] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    let current = true;
    void request({ action: "graceSetting" }).then((result) => {
      if (!current) return;
      if (result.status === "ready" && isGraceSetting(result.data)) {
        setSetting(result.data);
        setValue(String(result.data.graceDays));
        setLoadError("");
      } else setLoadError(result.status === "ready" ? "unavailable" : String(result.status));
    });
    return () => { current = false; };
  }, [request, reload]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!setting || lock.current) return;
    setSaved(false);
    const graceDays = /^\d{1,2}$/.test(value.trim()) ? Number(value.trim()) : NaN;
    if (!isGraceDays(graceDays)) return setError("invalid");
    setError("");
    lock.current = true;
    setBusy(true);
    try {
      const result = await request({ action: "saveGraceSetting", graceDays, revision: setting.revision });
      if (result.status === "ready" && isGraceSetting(result.data)) {
        setSetting(result.data);
        setValue(String(result.data.graceDays));
        setSaved(true);
      } else setError(result.status === "ready" ? "unavailable" : String(result.status));
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  const titleId = "grace-setting-title", hintId = "grace-setting-hint", errorId = "grace-setting-error";
  return (
    <Card aria-labelledby={titleId} className="mt-6 space-y-4">
      <h2 id={titleId} className="text-lg font-semibold text-brand-navy">{c("Subscription settings", "إعدادات الاشتراك")}</h2>
      {!setting && !loadError && <LoadingState>{c("Loading settings…", "جارٍ تحميل الإعدادات…")}</LoadingState>}
      {loadError && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-danger-foreground">
          <span>{pick(errors[loadError] ?? errors.unavailable)}</span>
          <Button variant="outline" onClick={() => { setLoadError(""); setReload((n) => n + 1); }}>{c("Retry", "إعادة المحاولة")}</Button>
        </div>
      )}
      {setting && (
        <form noValidate onSubmit={save} className="space-y-4">
          <div className="max-w-xs space-y-2">
            <Label htmlFor="grace-days">{c("Grace period (days)", "فترة السماح (بالأيام)")}</Label>
            <Input id="grace-days" name="graceDays" inputMode="numeric" dir="ltr" value={value} disabled={busy}
              onChange={(event) => { setValue(event.target.value); setSaved(false); }}
              aria-invalid={error === "invalid" ? true : undefined}
              aria-describedby={error ? `${hintId} ${errorId}` : hintId} />
          </div>
          <p id={hintId} className="text-sm text-muted-foreground">
            {c(
              `After a plan's end date, the company keeps working for this many days, then becomes read-only. Whole days from 0 to ${GRACE_DAYS_MAX}; applies to every company immediately.`,
              `بعد تاريخ انتهاء الباقة تستمر الشركة بالعمل هذا العدد من الأيام ثم تصبح للقراءة فقط. أيام كاملة من 0 إلى ${GRACE_DAYS_MAX}، وتُطبَّق على جميع الشركات فورًا.`,
            )}
          </p>
          {error && <p id={errorId} role="alert" className="text-sm text-danger-foreground">{pick(errors[error] ?? errors.unavailable)}</p>}
          <div aria-live="polite">{saved && <p role="status" className="text-sm text-success">{c("Grace period saved.", "تم حفظ فترة السماح.")}</p>}</div>
          <Button type="submit" variant="outline" disabled={busy}>{c("Save grace period", "حفظ فترة السماح")}</Button>
        </form>
      )}
    </Card>
  );
}

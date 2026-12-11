"use client";
import { useId, useState } from "react";
import { PackageCheck } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Toast } from "@/components/ui/toast";
import { useLocale } from "@/lib/i18n";
import { record } from "@/features/platform/platform-contract";
import { companyRefusalOf } from "@/lib/api/company-refusal";
import { isCompany, type Company } from "@/features/companies/company-contract";
import { useCompanyRequest } from "@/features/companies/company-client";
import { SettingsCard } from "./settings-card";
import { custodyNeedsConfirmation, custodySaveMessage } from "./custody-setting";

/**
 * OD-234: the driver custody switch (OD-232). The company administrator turns it
 * on (after a confirmation) or off; the page is admin-only (OD-211), so the
 * read-only line is for a READ_ONLY company. The server decides every write.
 */
export function CustodySection({ company, readOnly, onSaved }: { company: Company; readOnly: boolean; onSaved: (company: Company) => void }) {
  const { t } = useLocale();
  const request = useCompanyRequest();
  const switchId = useId(), explanationId = useId();
  const on = company.requireCustodyBeforeStart === true;
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: "success" | "danger" | "info" } | null>(null);

  async function save(next: boolean) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const result = await request({ action: "custody", revision: company.revision, requireCustodyBeforeStart: next });
    if (result.status === "ready" && record(result.data) && isCompany(result.data.company)) {
      onSaved(result.data.company);
      setMessage({ text: t(custodySaveMessage("ready", next)), tone: "success" });
    } else {
      const refusal = result.status === "conflict" ? companyRefusalOf(result) : null;
      if (result.status === "conflict" && !refusal) {
        // Another session changed the company: show its current values.
        const latest = await request({ action: "profile" });
        if (latest.status === "ready" && record(latest.data) && isCompany(latest.data.company)) onSaved(latest.data.company);
      }
      setMessage({ text: t(custodySaveMessage(String(result.status), next, refusal !== null)), tone: result.status === "conflict" && !refusal ? "info" : "danger" });
    }
    setBusy(false);
    setConfirming(false);
  }
  function toggle(next: boolean) {
    if (custodyNeedsConfirmation(next)) setConfirming(true);
    else void save(next);
  }

  return <SettingsCard id="custody" icon={PackageCheck} title={t("custody.section")}>
    <p id={explanationId} className="text-sm leading-6 text-muted-foreground">{t("custody.explanation")}</p>
    <div className="flex min-h-11 flex-wrap items-center gap-3">
      <input id={switchId} type="checkbox" role="switch" checked={on} aria-describedby={explanationId}
        disabled={busy || readOnly} onChange={(event) => toggle(event.target.checked)}
        className="size-5 shrink-0 accent-[var(--primary)] disabled:opacity-50" />
      <label htmlFor={switchId} className="min-w-0 flex-1 text-sm font-medium">{t("custody.switchLabel")}</label>
      {/* The state in words too, never only the control. */}
      <span className="text-sm font-semibold text-brand-navy" aria-hidden="true">{busy ? t("custody.saving") : t(on ? "custody.on" : "custody.off")}</span>
    </div>
    {readOnly && <p className="text-sm text-muted-foreground">{t("custody.readOnlyCompany")}</p>}
    {message && <Toast tone={message.tone} onDismiss={() => setMessage(null)} dismissLabel={t("custody.dismiss")}>{message.text}</Toast>}
    <ConfirmDialog open={confirming} pending={busy} title={t("custody.confirmOnTitle")} confirmLabel={t("custody.confirmOn")} cancelLabel={t("custody.cancel")}
      onConfirm={() => void save(true)} onClose={() => setConfirming(false)}>
      {t("custody.confirmOnBody")}
    </ConfirmDialog>
  </SettingsCard>;
}

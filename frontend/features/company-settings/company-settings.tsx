"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useProtectedSession } from "@/features/auth/session/session-context";
import { NoAccess } from "@/components/shared/no-access";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SectionNav } from "@/components/ui/section-nav";
import { StickySaveBar } from "@/components/ui/sticky-save-bar";
import { Toast } from "@/components/ui/toast";
import { useLocale } from "@/lib/i18n";
import { record } from "@/features/platform/platform-contract";
import { companyRefusalOf } from "@/lib/api/company-refusal";
import { refusalMessage } from "@/lib/company-refusal-copy";
import { isCompany, isCompanyUsage, type Company } from "@/features/companies/company-contract";
import { useCompanyRequest } from "@/features/companies/company-client";
import { companyErrors } from "@/features/companies/company-copy";
import { HeadquartersCard } from "@/features/company-hq/hq-card";
import { onHeadquartersEditorRequest } from "@/features/company-hq/hq-client";
import { BrandingSection } from "./branding-section";
import { CustodySection } from "./custody-section";
import { PROFILE_FORM_ID, ProfileSection } from "./profile-section";
import { SettingsHeader } from "./settings-header";
import { SubscriptionSection, type UsageState } from "./subscription-section";
import { SETTINGS_SECTIONS, sectionFromHash, type SettingsSection } from "./settings-sections";
import { isProfileDirty, profilePayload, profileValuesOf, type ProfileValues } from "./settings-form";
import { useLeaveGuard } from "./use-leave-guard";

/** OD-211: Company settings for the company administrator. */
export function CompanySettings() {
  const { user } = useProtectedSession();
  return user.role === "COMPANY_ADMIN" ? <Settings key={`${user.id}:${user.orgId}`} /> : <NoAccess />;
}

function Settings() {
  const { user } = useProtectedSession(), { locale, t } = useLocale(), c = (en: string, ar: string) => (locale === "ar" ? ar : en);
  const request = useCompanyRequest();
  const [company, setCompany] = useState<Company | null>(null);
  const [draft, setDraft] = useState<ProfileValues>({ name: "", phone: "", address: "", email: "", website: "", taxNumber: "" });
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [notice, setNotice] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [usage, setUsage] = useState<UsageState>({ status: "loading" });
  const [usageKey, setUsageKey] = useState(0);
  const [section, setSection] = useState<SettingsSection>(SETTINGS_SECTIONS[0]);
  const readOnly = user.company?.subscription?.phase === "READ_ONLY";

  const adopt = useCallback((next: Company) => { setCompany(next); setDraft(profileValuesOf(next)); }, []);
  useEffect(() => {
    let current = true;
    void request({ action: "profile" }).then(result => {
      if (!current) return;
      if (result.status === "ready" && record(result.data) && isCompany(result.data.company)) { adopt(result.data.company); setLoadError(""); }
      else setLoadError(String(result.status));
    });
    return () => { current = false; };
  }, [request, adopt]);
  useEffect(() => {
    let current = true;
    void request({ action: "usage" }).then(result => {
      if (!current) return;
      setUsage(result.status === "ready" && isCompanyUsage(result.data) ? { status: "ready", usage: result.data } : { status: "error", reason: result.status === "ready" ? "unavailable" : String(result.status) });
    });
    return () => { current = false; };
  }, [request, usageKey]);
  useEffect(() => {
    const fromHash = () => setSection(sectionFromHash(window.location.hash));
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);

  // The header chip's Headquarters item: show that section; when its card is not mounted (another tab at 390px) the hash makes the card open its editor on mount.
  useEffect(() => onHeadquartersEditorRequest(() => {
    if (!document.getElementById("headquarters")) history.replaceState(history.state, "", `${window.location.pathname}${window.location.search}#headquarters`);
    setSection("headquarters");
  }), []);

  const savedValues = useMemo(() => (company ? profileValuesOf(company) : null), [company]);
  const dirty = savedValues !== null && isProfileDirty(savedValues, draft);
  const guard = useLeaveGuard(dirty);

  function select(id: string) {
    const next = sectionFromHash(id);
    setSection(next);
    // #headquarters is the existing deep link that opens the headquarters editor (OD-25), so choosing that section never writes it.
    history.replaceState(history.state, "", `${window.location.pathname}${window.location.search}${next === "headquarters" ? "" : `#${next}`}`);
    document.getElementById(next)?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
  async function save() {
    if (!company || busy || !dirty) return;
    setBusy(true); setSaved(false); setSaveError(""); setNotice("");
    const result = await request({ action: "save", ...profilePayload(draft), revision: company.revision });
    if (result.status === "ready" && record(result.data) && isCompany(result.data.company)) {
      adopt(result.data.company); setSaved(true);
    } else if (result.status === "conflict" && companyRefusalOf(result) === null) {
      // Another session saved first: show the latest details and make the admin review them (the HQ editor does the same).
      const latest = await request({ action: "profile" });
      if (latest.status === "ready" && record(latest.data) && isCompany(latest.data.company)) {
        adopt(latest.data.company);
        setNotice(c("This company was changed in another session. The latest details are shown — review them and make your changes again.", "تغيّرت بيانات هذه الشركة في جلسة أخرى. تظهر أحدث البيانات — راجعها وأعد إجراء تعديلاتك."));
      } else setSaveError(c(...companyErrors.unavailable));
    } else {
      const refusal = companyRefusalOf(result);
      setSaveError(refusal ? refusalMessage(refusal, locale, t) : c(...(companyErrors[String(result.status)] ?? companyErrors.unavailable)));
    }
    setBusy(false);
  }

  if (!company)
    return <main className="max-w-5xl space-y-4">
      {loadError
        ? <p role="alert" className="rounded-md border border-danger-border bg-danger-background p-3 text-sm text-danger-foreground">{c(...(companyErrors[loadError] ?? companyErrors.unavailable))}</p>
        : <p role="status" className="text-sm text-muted-foreground">{c("Loading…", "جارٍ التحميل…")}</p>}
    </main>;

  const items = [
    { id: "branding", label: c("Branding", "الهوية"), content: <BrandingSection company={company} readOnly={readOnly} /> },
    { id: "profile", label: c("Profile", "بيانات الشركة"), content: <ProfileSection company={company} values={draft} onChange={setDraft} onSubmit={() => void save()} disabled={busy || readOnly}
      notice={readOnly ? c("The company is read-only, so its details cannot be changed.", "الشركة للقراءة فقط، لذلك لا يمكن تعديل بياناتها.") : notice} /> },
    { id: "headquarters", label: c("Headquarters", "المقر"), content: <HeadquartersCard user={user} /> },
    // OD-234: setCompany only, so unsaved profile edits stay in the form.
    { id: "custody", label: c("Custody", "العهدة"), content: <CustodySection company={company} readOnly={readOnly} onSaved={setCompany} /> },
    { id: "subscription", label: c("Subscription", "الاشتراك"), content: <SubscriptionSection company={company} subscription={user.company?.subscription} usage={usage} retry={() => { setUsage({ status: "loading" }); setUsageKey(value => value + 1); }} /> },
  ];
  return <main className="mx-auto max-w-5xl space-y-6">
    <SettingsHeader company={company} phase={user.company?.subscription?.phase} />
    {saved && <Toast onDismiss={() => setSaved(false)} dismissLabel={c("Dismiss", "إغلاق")}>{c("Company profile saved.", "تم حفظ بيانات الشركة.")}</Toast>}
    <SectionNav label={c("Settings sections", "أقسام الإعدادات")} items={items} current={section} onSelect={select} />
    {dirty && !readOnly && <StickySaveBar formId={PROFILE_FORM_ID} label={c("You have unsaved changes", "لديك تغييرات غير محفوظة")} saveLabel={busy ? c("Saving…", "جارٍ الحفظ…") : c("Save changes", "حفظ التغييرات")}
      discardLabel={c("Discard", "تجاهل")} saving={busy} error={saveError} onDiscard={() => { adopt(company); setSaveError(""); setNotice(""); }} />}
    {saveError && !dirty && <p role="alert" className="text-sm text-danger-foreground">{saveError}</p>}
    <ConfirmDialog open={guard.pending !== null} title={c("Discard unsaved changes?", "تجاهل التغييرات غير المحفوظة؟")} confirmLabel={c("Discard changes", "تجاهل التغييرات")}
      cancelLabel={c("Keep editing", "متابعة التعديل")} onConfirm={guard.leave} onClose={guard.stay}>
      {c("Your edits to the company details will be lost.", "ستفقد تعديلاتك على بيانات الشركة.")}
    </ConfirmDialog>
  </main>;
}

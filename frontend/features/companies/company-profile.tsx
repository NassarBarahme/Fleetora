"use client";
import { useEffect, useState, type FormEvent } from "react";
import { useProtectedSession } from "@/features/auth/session/session-context";
import { notifySessionChange } from "@/features/auth/session/session-events";
import { LogoutControl } from "@/features/auth/logout/logout-control";
import { LanguageSwitcher, useLocale } from "@/lib/i18n";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { NoAccess } from "@/components/shared/no-access";
import { record } from "@/features/platform/platform-contract";
import { companyRefusalOf, type CompanyRefusal } from "@/lib/api/company-refusal";
import { refusalMessage } from "@/lib/company-refusal-copy";
import { companyPlanName, isCompany, type Company } from "./company-contract";
import { useCompanyRequest } from "./company-client";
import { basicCompanyInput, CompanyFields } from "./company-fields";
import { companyErrors } from "./company-copy";
import { HeadquartersCard } from "@/features/company-hq/hq-card";
export function CompanyProfile({
  statusOnly = false,
}: {
  statusOnly?: boolean;
}) {
  const { user } = useProtectedSession();
  return (
    <Profile
      key={`${user.id}:${user.orgId}:${user.role}`}
      statusOnly={statusOnly}
    />
  );
}
function Profile({ statusOnly }: { statusOnly: boolean }) {
  const { user } = useProtectedSession(),
    { locale, t } = useLocale(),
    c = (en: string, ar: string) => (locale === "ar" ? ar : en);
  const request = useCompanyRequest(),
    [company, setCompany] = useState<Company | null>(null),
    [error, setError] = useState(""),
    [refusal, setRefusal] = useState<CompanyRefusal | null>(null),
    [busy, setBusy] = useState(false),
    [saved, setSaved] = useState(false),
    [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let current = true;
    request({ action: statusOnly ? "status" : "profile" }).then((result) => {
      if (!current) return;
      if (
        result.status === "ready" &&
        record(result.data) &&
        isCompany(result.data.company)
      ) {
        setCompany(result.data.company);
        setError("");
        setRefusal(null);
      } else {
        setCompany(null);
        setError(String(result.status));
        setRefusal(companyRefusalOf(result));
      }
    });
    return () => {
      current = false;
    };
  }, [request, statusOnly, refresh]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!company || busy) return;
    setBusy(true);
    setSaved(false);
    setError("");
    setRefusal(null);
    const result = await request({
      action: statusOnly ? "resubmit" : "save",
      ...basicCompanyInput(event.currentTarget),
      revision: company.revision,
    });
    setBusy(false);
    if (
      result.status === "ready" &&
      record(result.data) &&
      isCompany(result.data.company)
    ) {
      setCompany(result.data.company);
      setSaved(true);
    } else {
      setError(String(result.status));
      setRefusal(companyRefusalOf(result));
    }
  }
  if (!statusOnly && user.role !== "COMPANY_ADMIN") return <NoAccess />;
  const title = statusOnly
    ? company?.approvalStatus === "REJECTED"
      ? c("Your company registration was rejected", "رُفض تسجيل شركتك")
      : c("Your company is awaiting approval", "شركتك بانتظار الموافقة")
    : c("Company settings", "إعدادات الشركة");
  const content = (
    <>
      <h1 className="text-2xl font-semibold">{title}</h1>
      {error && (
        <p role="alert">
          {refusal
            ? refusalMessage(refusal, locale, t)
            : c(...(companyErrors[error] ?? companyErrors.unavailable))}
        </p>
      )}
      {!company && !error && (
        <p role="status">{c("Loading…", "جارٍ التحميل…")}</p>
      )}
      {company?.rejectionReason && (
        <p role="alert">{company.rejectionReason}</p>
      )}
      {company && statusOnly && company.approvalStatus === "PENDING" && (
        <p>
          {c(
            "Your company cannot operate until the platform approves registration.",
            "لا يمكن لشركتك العمل حتى توافق المنصة على التسجيل.",
          )}
        </p>
      )}
      {company &&
        (!statusOnly || company.approvalStatus === "REJECTED") &&
        user.role === "COMPANY_ADMIN" && (
          <form noValidate
            key={company.id + company.revision}
            onSubmit={save}
            className="space-y-4 rounded-xl border border-border bg-surface p-5"
          >
            <fieldset disabled={busy} className="space-y-4">
              <CompanyFields company={company} />
              {!statusOnly && (
                <p>
                  {c("Currency", "العملة")}: {company.currency} ·{" "}
                  {c("Plan", "الباقة")}: {companyPlanName(company.platformPlan, locale) ?? "—"}
                  <br />
                  {c(
                    "Activation, plan and currency are controlled by the platform.",
                    "التفعيل والخطة والعملة تتحكم بها المنصة.",
                  )}
                </p>
              )}
              <Button type="submit">
                {busy
                  ? c("Saving…", "جارٍ الحفظ…")
                  : statusOnly
                    ? c("Save and resubmit", "تعديل وإعادة تقديم")
                    : c("Save company profile", "حفظ بيانات الشركة")}
              </Button>
            </fieldset>
          </form>
        )}
      {saved && (
        <p role="status">
          {c("Company profile saved.", "تم حفظ بيانات الشركة.")}
        </p>
      )}
      {!statusOnly && user.role === "COMPANY_ADMIN" && <HeadquartersCard user={user} />}
      {statusOnly && (
        <Button
          variant="outline"
          onClick={() => {
            setRefresh((v) => v + 1);
            notifySessionChange();
          }}
        >
          {c("Check status", "تحديث الحالة")}
        </Button>
      )}
    </>
  );
  if (!statusOnly)
    return <main className="max-w-2xl space-y-6">{content}</main>;
  return (
    <div className="min-h-svh bg-background text-foreground">
      <header className="flex h-16 items-center justify-between gap-3 border-b border-border bg-surface px-4 sm:px-8">
        <span className="flex min-w-0 items-center gap-3">
          <Image
            src="/fleetora-logo.png"
            alt=""
            aria-hidden="true"
            width={36}
            height={36}
            className="size-9 shrink-0 object-contain"
          />
          <span className="truncate text-lg font-semibold tracking-tight">
            Fleetora
          </span>
        </span>
        <div className="flex shrink-0 items-center gap-2">
          <LanguageSwitcher />
          <LogoutControl tone="surface" />
        </div>
      </header>
      <main className="flex justify-center px-4 py-10 sm:px-8 sm:py-16">
        <section className="w-full max-w-xl space-y-5 rounded-xl border border-border bg-surface p-6 shadow-sm sm:p-8">
          {content}
        </section>
      </main>
    </div>
  );
}

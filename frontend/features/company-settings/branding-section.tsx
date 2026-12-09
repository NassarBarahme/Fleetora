"use client";
import { ImageIcon } from "lucide-react";
import { CompanyLogo } from "@/components/shared/company-logo";
import { useLocale } from "@/lib/i18n";
import type { Company } from "@/features/companies/company-contract";
import { SettingsCard } from "./settings-card";

/** OD-211/OD-216: how the company is identified. The logo itself arrives with the upload (OD-214, OD-215). */
export function BrandingSection({ company }: { company: Company }) {
  const { locale } = useLocale(), c = (en: string, ar: string) => (locale === "ar" ? ar : en);
  return <SettingsCard id="branding" icon={ImageIcon} title={c("Branding", "الهوية")}
    hint={c("Your logo identifies the company in the header, the sidebar and this page.", "يعرّف شعارك بالشركة في الترويسة والشريط الجانبي وهذه الصفحة.")}>
    <div className="flex flex-wrap items-center gap-4">
      <CompanyLogo name={company.name} size={96} />
      <p className="max-w-md text-sm leading-6 text-muted-foreground">{c("Until a logo is added, your company's initials are shown.", "إلى أن يُضاف شعار، تظهر الأحرف الأولى من اسم شركتك.")}</p>
    </div>
  </SettingsCard>;
}

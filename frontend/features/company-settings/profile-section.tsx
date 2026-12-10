"use client";
import { Building2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale } from "@/lib/i18n";
import type { Company } from "@/features/companies/company-contract";
import type { ProfileValues } from "./settings-form";
import { SettingsCard } from "./settings-card";

export const PROFILE_FORM_ID = "company-profile-form";

/** OD-211: the editable company details. The server limits are repeated as constraints so the shared validation guard explains them. */
export function ProfileSection({ company, values, onChange, onSubmit, disabled, notice }: {
  company: Company; values: ProfileValues; onChange: (next: ProfileValues) => void; onSubmit: () => void; disabled: boolean; notice: string;
}) {
  const { locale } = useLocale(), c = (en: string, ar: string) => (locale === "ar" ? ar : en);
  return <SettingsCard id="profile" icon={Building2} title={c("Profile", "بيانات الشركة")} hint={c("How your company appears to your team and your merchants.", "كيف تظهر شركتك لفريقك وتجارك.")}>
    {notice && <p role="alert" className="rounded-md border border-warning-border bg-warning-background p-3 text-sm leading-6 text-warning">{notice}</p>}
    <form id={PROFILE_FORM_ID} noValidate onSubmit={event => { event.preventDefault(); onSubmit(); }} className="space-y-4">
      <fieldset disabled={disabled} className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="company-name">{c("Company name", "اسم الشركة")}</Label>
          <Input id="company-name" name="name" value={values.name} onChange={event => onChange({ ...values, name: event.target.value })} required minLength={2} maxLength={160} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="company-email">{c("Company email", "البريد الإلكتروني للشركة")}</Label>
          <Input id="company-email" name="email" type="email" dir="ltr" autoComplete="off" value={values.email} onChange={event => onChange({ ...values, email: event.target.value })} maxLength={254} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="company-phone">{c("Company phone", "هاتف الشركة")}</Label>
          <Input id="company-phone" name="phone" type="tel" dir="ltr" value={values.phone} onChange={event => onChange({ ...values, phone: event.target.value })} maxLength={40} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="company-website">{c("Website", "الموقع الإلكتروني")}</Label>
          <Input id="company-website" name="website" type="url" dir="ltr" inputMode="url" placeholder="https://" value={values.website} onChange={event => onChange({ ...values, website: event.target.value })} maxLength={2048}
            pattern="https?:\/\/.+" title={c("Enter a web address that starts with http:// or https://.", "أدخل عنوان ويب يبدأ بـ http:// أو https://.")} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="company-tax-number">{c("Tax number", "الرقم الضريبي")}</Label>
          <Input id="company-tax-number" name="taxNumber" dir="ltr" autoComplete="off" value={values.taxNumber} onChange={event => onChange({ ...values, taxNumber: event.target.value })} maxLength={40}
            pattern="[\p{L}\p{N}][\p{L}\p{N} .\/_\-]*" title={c("Use letters, digits, spaces and - . / _ only.", "استخدم أحرفًا وأرقامًا ومسافات و - . / _ فقط.")} />
        </div>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="company-address">{c("Company address", "عنوان الشركة")}</Label>
          <Input id="company-address" name="address" value={values.address} onChange={event => onChange({ ...values, address: event.target.value })} maxLength={500} />
        </div>
      </fieldset>
    </form>
    <p className="border-t border-border pt-4 text-sm leading-6 text-muted-foreground">
      {c("Currency", "العملة")}: <bdi dir="ltr" className="font-medium text-foreground">{company.currency}</bdi> · {c("Activation, plan and currency are controlled by the platform.", "التفعيل والباقة والعملة تتحكم بها المنصة.")}
    </p>
  </SettingsCard>;
}

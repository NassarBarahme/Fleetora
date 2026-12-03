"use client";
import Link from "next/link";
import { SessionGate } from "@/features/auth/session/session-gate";
import { useLocale } from "@/lib/i18n";
import { CompaniesList } from "./companies-list";
import { CompanyDetailsPage } from "./company-details";

/** Platform console companies: the list (OD-75) or one company's details (OD-74), SUPER_ADMIN only. */
export function PlatformCompanies({ id }: { id?: string }) {
  const { locale } = useLocale();
  return (
    <SessionGate loginPath="/platform/login">
      {(user) =>
        user.role === "PLATFORM_ADMIN" ? (
          id ? <CompanyDetailsPage key={`${user.id}:${id}`} id={id} /> : <CompaniesList key={user.id} />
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

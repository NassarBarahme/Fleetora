"use client";
import Link from "next/link";
import { SessionGate } from "@/features/auth/session/session-gate";
import { useLocale } from "@/lib/i18n";
import { AuditLog } from "./audit-log";

/** Platform console audit log, SUPER_ADMIN only (OD-55; the API enforces it). */
export function PlatformAudit() {
  const { locale } = useLocale();
  return (
    <SessionGate loginPath="/platform/login">
      {(user) =>
        user.role === "PLATFORM_ADMIN" ? <AuditLog key={user.id} /> : (
          <main className="p-8">
            <p role="alert">{locale === "ar" ? "يلزم حساب منصة Fleetora للوصول." : "Platform access required"}</p>
            <Link href="/app">{locale === "ar" ? "العودة إلى الشركة" : "Back to company"}</Link>
          </main>
        )
      }
    </SessionGate>
  );
}

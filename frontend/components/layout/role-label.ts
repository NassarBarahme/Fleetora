import type { SessionUser } from "@/lib/auth/session.types";
import type { TranslationKey } from "@/lib/i18n";

/** The role name shown next to the signed-in user (user menu and mobile navigation). */
export function roleLabelFor(user: SessionUser, t: (key: TranslationKey) => string): string {
  switch (user.role) {
    case "COMPANY_ADMIN": return t("Company administrator");
    case "PLATFORM_ADMIN": return t("Platform administrator");
    case "MERCHANT": return t("Merchant");
    case "OPERATIONS": return t("Operations");
    case "WAREHOUSE": return t("Warehouse staff");
    default: return t("Accountant");
  }
}

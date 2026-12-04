import "server-only";
import { readBackendBody } from "@/lib/api/backend.server";
import {
  companyRefusalFrom,
  type CompanyRefusal,
} from "@/lib/api/company-refusal";

export type ConflictResult = { status: "conflict"; refusal?: CompanyRefusal };

/**
 * OD-90/OD-98: the one place a company-app write turns a 409 into the shared
 * refusal. Feature-specific 409 mapping runs only after this, so every form
 * reads the same AR/EN message; a plain 409 stays a bare conflict.
 */
export async function companyConflict(
  response: Response,
): Promise<ConflictResult> {
  const refusal = companyRefusalFrom(await readBackendBody(response));
  return refusal ? { status: "conflict", refusal } : { status: "conflict" };
}

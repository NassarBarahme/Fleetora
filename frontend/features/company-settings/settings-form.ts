import type { Company } from "@/features/companies/company-contract";

/** The writable company profile fields (OD-211); currency, plan and approval belong to the platform. */
export type ProfileValues = { name: string; phone: string; address: string; email: string; website: string; taxNumber: string };
const FIELDS = ["name", "phone", "address", "email", "website", "taxNumber"] as const;

export const profileValuesOf = (company: Pick<Company, "name" | "phone" | "address" | "email" | "website" | "taxNumber">): ProfileValues => ({
  name: company.name,
  phone: company.phone ?? "",
  address: company.address ?? "",
  email: company.email ?? "",
  website: company.website ?? "",
  taxNumber: company.taxNumber ?? "",
});

/** The exact values the server stores: every field trimmed. */
export const profilePayload = (values: ProfileValues): ProfileValues => ({
  name: values.name.trim(),
  phone: values.phone.trim(),
  address: values.address.trim(),
  email: values.email.trim(),
  website: values.website.trim(),
  taxNumber: values.taxNumber.trim(),
});

/** Dirty means the trimmed draft differs from the saved company, so stray spaces never raise the save bar. */
export function isProfileDirty(saved: ProfileValues, draft: ProfileValues): boolean {
  const a = profilePayload(saved), b = profilePayload(draft);
  return FIELDS.some((field) => a[field] !== b[field]);
}

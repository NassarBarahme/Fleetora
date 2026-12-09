/** OD-212: the writable profile fields in a fixed order (the audit lists names in this order). */
export const PROFILE_FIELDS = ['name', 'phone', 'address', 'email', 'website', 'taxNumber'] as const;
export type ProfileField = (typeof PROFILE_FIELDS)[number];
export type StoredProfile = { name: string } & Record<Exclude<ProfileField, 'name'>, string | null>;
export type ProfileInput = { name: string } & Partial<Record<Exclude<ProfileField, 'name'>, string>>;

const blank = (value: string | null | undefined) => (value ?? '').trim() || null;

/**
 * The values to store. Phone and address keep their established meaning (a missing value
 * clears them, the web form always sends both); the OD-212 fields leave the stored value
 * alone when absent and clear it when empty.
 */
export function nextProfile(before: StoredProfile, input: ProfileInput): StoredProfile {
  return {
    name: input.name.trim(),
    phone: blank(input.phone),
    address: blank(input.address),
    email: input.email === undefined ? before.email : blank(input.email),
    website: input.website === undefined ? before.website : blank(input.website),
    taxNumber: input.taxNumber === undefined ? before.taxNumber : blank(input.taxNumber),
  };
}

/** Names of the fields that really change, never their values (OD-212 audit). */
export function changedProfileFields(before: StoredProfile, input: ProfileInput): ProfileField[] {
  const next = nextProfile(before, input);
  return PROFILE_FIELDS.filter((field) => before[field] !== next[field]);
}

/** OD-211: the sections of Company settings, in display order; OD-234 adds Custody. */
export const SETTINGS_SECTIONS = ["branding", "profile", "headquarters", "custody", "subscription"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export const isSettingsSection = (value: unknown): value is SettingsSection => SETTINGS_SECTIONS.some((section) => section === value);

/** The URL hash picks the section (`#headquarters`); anything else opens the first one. */
export function sectionFromHash(hash: string): SettingsSection {
  const name = hash.startsWith("#") ? hash.slice(1) : hash;
  return isSettingsSection(name) ? name : SETTINGS_SECTIONS[0];
}

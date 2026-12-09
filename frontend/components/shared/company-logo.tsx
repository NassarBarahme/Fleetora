import { cn } from "@/lib/utils";

/** Up to two letters from the first two words; Arabic names keep their first letters. */
export function companyInitials(name: string): string {
  const words = name.replace(/^(شركة|مؤسسة)\s+/, "").trim().split(/\s+/).filter(Boolean);
  const letters = words.slice(0, 2).map(word => Array.from(word.replace(/^ال(?=\S{2,})/, ""))[0] ?? "");
  return letters.join("").toLocaleUpperCase() || "?";
}

const sizes = { 32: "size-8 text-xs", 40: "size-10 text-sm", 72: "size-[4.5rem] text-2xl", 96: "size-24 text-3xl" } as const;
export type CompanyLogoSize = keyof typeof sizes;

/**
 * UI-00 CompanyLogo (DESIGN_SYSTEM.md): the company logo, or the amber initials avatar when
 * there is none. Decorative: the company name is always shown next to it.
 */
export function CompanyLogo({ name, size = 40, className }: { name: string; size?: CompanyLogoSize; className?: string }) {
  return <span data-testid="company-logo" aria-hidden="true"
    className={cn("grid shrink-0 place-items-center rounded-lg border border-border bg-primary font-semibold text-primary-foreground", sizes[size], className)}>
    {companyInitials(name)}
  </span>;
}

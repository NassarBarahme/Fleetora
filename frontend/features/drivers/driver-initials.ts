/** The Arabic definite article; skipped when a name part starts with it (إياد الشيخ → إش). */
const ARTICLE = "ال";

function initial(part: string): string {
  const letters = Array.from(part.startsWith(ARTICLE) && part.length > ARTICLE.length ? part.slice(ARTICLE.length) : part);
  return letters[0];
}

/** Initials from the first and last name parts, by user-perceived character. */
export function driverInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  const first = initial(parts[0]);
  return parts.length > 1 ? first + initial(parts[parts.length - 1]) : first;
}

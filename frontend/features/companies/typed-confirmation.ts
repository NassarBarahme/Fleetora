type Copy = [string, string];

/** Suspending a company or voiding a payment needs the company name typed: exact, case-sensitive, trimmed. */
export function nameConfirmed(typed: string, name: string): boolean {
  const expected = name.trim();
  return expected.length > 0 && typed.trim() === expected;
}

export const typedNameCopy: Record<"label" | "hint", Copy> = {
  label: ["Type the company name to confirm", "اكتب اسم الشركة للتأكيد"],
  hint: ["The name must match exactly:", "يجب أن يطابق الاسم تمامًا:"],
};

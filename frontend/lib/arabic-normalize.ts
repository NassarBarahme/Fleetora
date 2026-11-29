/**
 * Search-only text folding (UX-01): Arabic letter variants, diacritics, tatweel,
 * Arabic-Indic/Persian digits and case. Never use it to alter stored values.
 */
const DIGITS: Record<string, string> = {
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
};

export function latinDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, digit => DIGITS[digit] ?? digit);
}

export function normalizeArabic(value: string): string {
  return value
    .replace(/[ً-ٰٟۖ-ۭ]/g, "") // harakat, shadda, sukun, superscript alef, Quranic marks
    .replace(/ـ/g, "") // tatweel
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي");
}

export function normalizeSearchText(value: string): string {
  return latinDigits(normalizeArabic(value))
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’`ʼ-]/g, " ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

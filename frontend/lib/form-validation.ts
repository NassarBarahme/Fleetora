/**
 * UI-00: forms use noValidate; Fleetora shows its own accessible, localized field
 * messages instead of native browser bubbles. Constraint attributes (required,
 * minLength, type=email, …) stay on the fields and still block submission.
 */
export type FieldValidity = Pick<ValidityState,
  "valueMissing" | "typeMismatch" | "patternMismatch" | "tooLong" | "tooShort" |
  "rangeUnderflow" | "rangeOverflow" | "stepMismatch" | "badInput" | "customError">;

export type ValidatedField = {
  validity: FieldValidity;
  type: string;
  tagName: string;
  minLength: number;
  maxLength: number;
  min: string;
  max: string;
  title: string;
  validationMessage: string;
};

type Locale = "ar" | "en";
const copy = (locale: Locale, en: string, ar: string) => (locale === "ar" ? ar : en);

export function fieldValidationMessage(field: ValidatedField, locale: Locale): string | null {
  const { validity } = field;
  // An application-supplied message (setCustomValidity) is already localized and specific.
  if (validity.customError && field.validationMessage) return field.validationMessage;
  if (validity.valueMissing) {
    if (field.type === "checkbox") return copy(locale, "Check this box to continue.", "حدّد هذا المربع للمتابعة.");
    if (field.type === "radio" || field.tagName === "SELECT") return copy(locale, "Choose an option.", "اختر خيارًا.");
    if (field.type === "file") return copy(locale, "Choose a file.", "اختر ملفًا.");
    return copy(locale, "This field is required.", "هذا الحقل مطلوب.");
  }
  if (validity.badInput) return copy(locale, "Enter a valid number.", "أدخل رقمًا صالحًا.");
  if (validity.typeMismatch) {
    if (field.type === "email") return copy(locale, "Enter a valid email address, like name@company.com.", "أدخل بريدًا إلكترونيًا صالحًا، مثل name@company.com.");
    if (field.type === "url") return copy(locale, "Enter a valid web address, like https://example.com.", "أدخل عنوان ويب صالحًا، مثل https://example.com.");
    return copy(locale, "Enter a valid value.", "أدخل قيمة صالحة.");
  }
  if (validity.tooShort) return copy(locale, `Use at least ${field.minLength} characters.`, `استخدم ${field.minLength} أحرف على الأقل.`);
  if (validity.tooLong) return copy(locale, `Use at most ${field.maxLength} characters.`, `استخدم ${field.maxLength} حرفًا كحد أقصى.`);
  if (validity.rangeUnderflow) return copy(locale, `Enter ${field.min} or more.`, `أدخل ${field.min} أو أكثر.`);
  if (validity.rangeOverflow) return copy(locale, `Enter ${field.max} or less.`, `أدخل ${field.max} أو أقل.`);
  if (validity.stepMismatch) return copy(locale, "Enter a valid value.", "أدخل قيمة صالحة.");
  if (validity.patternMismatch) return field.title.trim() || copy(locale, "Use the requested format.", "استخدم الصيغة المطلوبة.");
  return null;
}

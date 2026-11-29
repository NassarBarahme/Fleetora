import { expect, test } from "@playwright/test";
import { fieldValidationMessage, type ValidatedField, type FieldValidity } from "@/lib/form-validation";

const valid: FieldValidity = { valueMissing: false, typeMismatch: false, patternMismatch: false, tooLong: false, tooShort: false, rangeUnderflow: false, rangeOverflow: false, stepMismatch: false, badInput: false, customError: false };
const field = (validity: Partial<FieldValidity>, extra: Partial<ValidatedField> = {}): ValidatedField =>
  ({ validity: { ...valid, ...validity }, type: "text", tagName: "INPUT", minLength: -1, maxLength: -1, min: "", max: "", title: "", validationMessage: "", ...extra });

test("our own messages replace native bubbles in English and Arabic", () => {
  expect(fieldValidationMessage(field({ valueMissing: true }), "en")).toBe("This field is required.");
  expect(fieldValidationMessage(field({ valueMissing: true }), "ar")).toBe("هذا الحقل مطلوب.");
  expect(fieldValidationMessage(field({ valueMissing: true }, { type: "checkbox" }), "en")).toBe("Check this box to continue.");
  expect(fieldValidationMessage(field({ valueMissing: true }, { tagName: "SELECT", type: "select-one" }), "ar")).toBe("اختر خيارًا.");
  expect(fieldValidationMessage(field({ typeMismatch: true }, { type: "email" }), "en")).toBe("Enter a valid email address, like name@company.com.");
  expect(fieldValidationMessage(field({ tooShort: true }, { minLength: 8 }), "en")).toBe("Use at least 8 characters.");
  expect(fieldValidationMessage(field({ tooShort: true }, { minLength: 8 }), "ar")).toBe("استخدم 8 أحرف على الأقل.");
  expect(fieldValidationMessage(field({ rangeOverflow: true }, { max: "90" }), "en")).toBe("Enter 90 or less.");
  expect(fieldValidationMessage(field({ rangeUnderflow: true }, { min: "1" }), "ar")).toBe("أدخل 1 أو أكثر.");
  expect(fieldValidationMessage(field({ badInput: true }, { type: "number" }), "en")).toBe("Enter a valid number.");
});

test("pattern hints and application custom messages are preserved", () => {
  expect(fieldValidationMessage(field({ patternMismatch: true }, { title: "Use 8 characters with a digit" }), "en")).toBe("Use 8 characters with a digit");
  expect(fieldValidationMessage(field({ patternMismatch: true }), "en")).toBe("Use the requested format.");
  expect(fieldValidationMessage(field({ customError: true }, { validationMessage: "Choose a merchant from the list." }), "en")).toBe("Choose a merchant from the list.");
  expect(fieldValidationMessage(field({}), "en")).toBeNull();
});

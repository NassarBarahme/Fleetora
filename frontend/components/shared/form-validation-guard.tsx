"use client";

import { useEffect } from "react";
import { useLocale } from "@/lib/i18n";
import { fieldValidationMessage, type ValidatedField } from "@/lib/form-validation";

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const MESSAGE_ATTRIBUTE = "data-field-validation";

function fields(form: HTMLFormElement): Field[] {
  return Array.from(form.elements).filter((element): element is Field =>
    element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement);
}
/** Visually hidden helper inputs (e.g. a primitive's form value) are mirrored by a visible control. */
function visible(field: Field): boolean {
  return field.type !== "hidden" && field.getClientRects().length > 0 && getComputedStyle(field).visibility !== "hidden" && field.getAttribute("aria-hidden") !== "true";
}
function describe(field: Field): ValidatedField {
  const input = field instanceof HTMLInputElement ? field : null;
  const text = field instanceof HTMLSelectElement ? null : field;
  return { validity: field.validity, type: field.type, tagName: field.tagName, validationMessage: field.validationMessage, title: field.title,
    minLength: text?.minLength ?? -1, maxLength: text?.maxLength ?? -1, min: input?.min ?? "", max: input?.max ?? "" };
}
function messageId(field: Field, index: number): string {
  return `${field.id || field.name || "field"}-validation-${index}`.replace(/[^A-Za-z0-9_-]/g, "-");
}
/** Removes a field's guard message; controls that validate after React renders call this once they become valid. */
export function clearFieldValidation(field: Field) { clear(field); }
function clear(field: Field) {
  const id = field.getAttribute(`${MESSAGE_ATTRIBUTE}-id`);
  if (!id) return;
  document.getElementById(id)?.remove();
  field.removeAttribute(`${MESSAGE_ATTRIBUTE}-id`);
  const described = (field.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(token => token && token !== id);
  if (described.length) field.setAttribute("aria-describedby", described.join(" ")); else field.removeAttribute("aria-describedby");
  if (field.getAttribute(`${MESSAGE_ATTRIBUTE}-invalid`) === "true") { field.removeAttribute("aria-invalid"); field.removeAttribute(`${MESSAGE_ATTRIBUTE}-invalid`); }
}
function show(field: Field, text: string, index: number) {
  clear(field);
  const id = messageId(field, index);
  const message = document.createElement("p");
  message.id = id;
  message.setAttribute(MESSAGE_ATTRIBUTE, "");
  message.className = "mt-1.5 text-xs leading-5 text-destructive";
  message.textContent = text;
  // After the control's own wrapper when it is decorated (e.g. a password toggle).
  const anchor = field.parentElement?.classList.contains("relative") ? field.parentElement : field;
  anchor.insertAdjacentElement("afterend", message);
  field.setAttribute(`${MESSAGE_ATTRIBUTE}-id`, id);
  field.setAttribute("aria-describedby", [field.getAttribute("aria-describedby"), id].filter(Boolean).join(" "));
  if (field.getAttribute("aria-invalid") !== "true") { field.setAttribute("aria-invalid", "true"); field.setAttribute(`${MESSAGE_ATTRIBUTE}-invalid`, "true"); }
}

/**
 * UI-00: every form is noValidate. Constraint attributes still block submission here;
 * Fleetora's own localized messages, aria-invalid and aria-describedby replace the
 * browser's native bubbles, and focus moves to the first invalid field.
 */
export function FormValidationGuard() {
  const { locale } = useLocale();
  useEffect(() => {
    const onSubmit = (event: SubmitEvent) => {
      const form = event.target;
      // data-validation="custom": the form shows its own field messages before submitting.
      if (!(form instanceof HTMLFormElement) || !form.noValidate || form.dataset.validation === "custom" || form.checkValidity()) return;
      const invalid = fields(form).filter(field => field.willValidate && !field.validity.valid);
      const shown = invalid.filter(visible);
      // Nothing the user can act on: leave submission to the form's own handling.
      if (!shown.length) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      fields(form).forEach(clear);
      shown.forEach((field, index) => {
        const text = fieldValidationMessage(describe(field), locale);
        if (text) show(field, text, index);
      });
      shown[0]?.focus();
    };
    const onEdit = (event: Event) => {
      const field = event.target;
      if ((field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement) && field.validity.valid) clear(field);
    };
    // Capture on document runs before React's root listeners, so an invalid submit
    // never reaches a form's onSubmit or server action.
    document.addEventListener("submit", onSubmit, true);
    document.addEventListener("input", onEdit, true);
    document.addEventListener("change", onEdit, true);
    return () => {
      document.removeEventListener("submit", onSubmit, true);
      document.removeEventListener("input", onEdit, true);
      document.removeEventListener("change", onEdit, true);
    };
  }, [locale]);
  return null;
}

"use client";
import { useEffect, useRef, useState } from "react";
import { unstable_rethrow } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { withSessionLock } from "@/lib/auth/session-lock";
import { useLocale, type TranslationKey } from "@/lib/i18n";
import { refusalMessage } from "@/lib/company-refusal-copy";
import { parseCoordinate } from "@/features/company-hq/coordinate-input";
import { writeWarehouseAction } from "../warehouses.action";
import {
  isValidWarehouseInput,
  normalizeWarehouseInput,
  type Warehouse,
  type WarehouseScope,
  type WarehouseWriteResult,
} from "../warehouses.types";

type PinErrors = { latitude?: TranslationKey; longitude?: TranslationKey };
const textareaClass =
  "w-full rounded-md border border-[var(--control-border)] bg-surface px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-ring";

/** Reads the optional map pin: both coordinates, or neither. Errors are shown beside the fields. */
function readPin(latitudeText: string, longitudeText: string):
  | { ok: true; latitude: number | null; longitude: number | null }
  | { ok: false; errors: PinErrors } {
  const blankLatitude = latitudeText.trim() === "";
  const blankLongitude = longitudeText.trim() === "";
  if (blankLatitude && blankLongitude)
    return { ok: true, latitude: null, longitude: null };
  const errors: PinErrors = {};
  if (blankLatitude !== blankLongitude)
    errors[blankLatitude ? "latitude" : "longitude"] =
      "Enter both coordinates or leave both empty.";
  const latitude = blankLatitude ? null : parseCoordinate(latitudeText, "latitude");
  const longitude = blankLongitude ? null : parseCoordinate(longitudeText, "longitude");
  if (latitude && !latitude.ok) errors.latitude = "Use a value from -90 to 90.";
  if (longitude && !longitude.ok) errors.longitude = "Use a value from -180 to 180.";
  if (errors.latitude || errors.longitude) return { ok: false, errors };
  if (!latitude?.ok || !longitude?.ok) return { ok: false, errors };
  return { ok: true, latitude: latitude.value, longitude: longitude.value };
}

type Failure = Exclude<WarehouseWriteResult["status"], "saved">;
const shared = {
  invalid: "Check the warehouse details and map pin, then try again.",
  unavailable: "Warehouses could not be saved right now. Please try again.",
  unauthenticated: "Sign in again to continue.",
  forbidden: "Company administrator access is required.",
  changed: "Your session changed. Reload this page before continuing.",
  "not-found": "This warehouse is no longer available. Refresh the list.",
  uncertain:
    "We could not confirm whether the change was saved. Refresh to check before trying again.",
} as const satisfies Record<Exclude<Failure, "conflict">, TranslationKey>;

// A conflict means different things for an edit and an archive.
export function warehouseWriteMessage(
  status: Failure,
  kind: "save" | "archive",
  duplicateName = false,
): TranslationKey {
  if (status !== "conflict") return shared[status];
  if (duplicateName)
    return "A warehouse with this name already exists. Choose a different name.";
  return kind === "archive"
    ? "This warehouse has open pickup requests. Complete or cancel them before archiving."
    : "This warehouse was archived. Restore it before editing.";
}

export function WarehouseEditor({
  warehouse,
  scope,
  onClose,
  onSaved,
}: {
  warehouse: Warehouse | null;
  scope: WarehouseScope;
  onClose: () => void;
  onSaved: (warehouse: Warehouse) => void;
}) {
  const { t, locale } = useLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const active = useRef(true);
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<WarehouseWriteResult | null>(null);
  const [pinErrors, setPinErrors] = useState<PinErrors>({});
  useEffect(() => {
    active.current = true;
    dialog.current?.showModal();
    nameInput.current?.focus();
    return () => {
      active.current = false;
    };
  }, []);
  const locked = pending || result?.status === "uncertain";

  async function submit(form: HTMLFormElement) {
    if (busy.current || result?.status === "uncertain") return;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(name) ?? "");
    const pin = readPin(text("latitude"), text("longitude"));
    setPinErrors(pin.ok ? {} : pin.errors);
    const input = normalizeWarehouseInput({
      name: text("name"),
      address: text("address"),
      phone: text("phone"),
      contactName: text("contactName"),
      openingHours: text("openingHours"),
      instructions: text("instructions"),
      latitude: pin.ok ? pin.latitude : null,
      longitude: pin.ok ? pin.longitude : null,
    });
    if (!pin.ok || !isValidWarehouseInput(input)) {
      setResult({ status: "invalid" });
      return;
    }
    busy.current = true;
    setPending(true);
    setResult(null);
    try {
      const next = await withSessionLock(() =>
        writeWarehouseAction(
          scope,
          warehouse
            ? { kind: "edit", id: warehouse.id, input }
            : { kind: "create", input },
        ),
      );
      if (!active.current) return;
      if (next.status === "saved") onSaved(next.data);
      else setResult(next);
    } catch (error) {
      unstable_rethrow(error);
      if (active.current) setResult({ status: "uncertain" });
    } finally {
      busy.current = false;
      if (active.current) setPending(false);
    }
  }

  const invalid = result?.status === "invalid" || undefined;
  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      onCancel={(event) => {
        if (pending) event.preventDefault();
      }}
      aria-labelledby="warehouse-editor-title"
      aria-describedby="warehouse-editor-description"
      className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-lg overflow-y-auto rounded-lg border border-border bg-surface p-5 text-foreground shadow-lg backdrop:bg-sidebar-navy/55 sm:p-6"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="warehouse-editor-title" className="text-lg font-semibold">
            {warehouse ? t("Edit warehouse") : t("Add warehouse")}
          </h2>
          <p
            id="warehouse-editor-description"
            className="mt-2 text-sm leading-6 text-muted-foreground"
          >
            {t(
              "Warehouses are the company locations where parcels are received and stored.",
            )}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={pending}
          onClick={() => dialog.current?.close()}
        >
          {t("Close")}
        </Button>
      </div>
      <form
        noValidate data-validation="custom"
        className="mt-6 space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(event.currentTarget);
        }}
      >
        <fieldset disabled={locked} className="grid gap-5">
          <div className="space-y-2">
            <Label htmlFor="warehouse-name">{t("Warehouse name")}</Label>
            <Input
              id="warehouse-name"
              name="name"
              ref={nameInput}
              required
              minLength={2}
              maxLength={120}
              autoComplete="off"
              defaultValue={warehouse?.name ?? ""}
              aria-describedby="warehouse-name-hint"
              aria-invalid={invalid}
            />
            <p id="warehouse-name-hint" className="text-xs text-muted-foreground">
              {t("Use 2 to 120 characters.")}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="warehouse-address">{t("Address")}</Label>
            <Input
              id="warehouse-address"
              name="address"
              required
              minLength={5}
              maxLength={300}
              autoComplete="off"
              defaultValue={warehouse?.address ?? ""}
              aria-describedby="warehouse-address-hint"
              aria-invalid={invalid}
            />
            <p
              id="warehouse-address-hint"
              className="text-xs text-muted-foreground"
            >
              {t("Use 5 to 300 characters.")}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="warehouse-phone">{t("Phone")}</Label>
            <Input
              id="warehouse-phone"
              name="phone"
              type="tel"
              dir="ltr"
              maxLength={30}
              autoComplete="off"
              defaultValue={warehouse?.phone ?? ""}
              aria-describedby="warehouse-phone-hint"
            />
            <p id="warehouse-phone-hint" className="text-xs text-muted-foreground">
              {t("Optional. Up to 30 characters.")}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="warehouse-contact">{t("Contact person")}</Label>
            <Input
              id="warehouse-contact"
              name="contactName"
              maxLength={120}
              autoComplete="off"
              defaultValue={warehouse?.contactName ?? ""}
              aria-describedby="warehouse-contact-hint"
            />
            <p id="warehouse-contact-hint" className="text-xs text-muted-foreground">
              {t("Optional. Up to 120 characters.")}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="warehouse-hours">{t("Opening hours")}</Label>
            <Input
              id="warehouse-hours"
              name="openingHours"
              maxLength={300}
              autoComplete="off"
              defaultValue={warehouse?.openingHours ?? ""}
              aria-describedby="warehouse-hours-hint"
            />
            <p id="warehouse-hours-hint" className="text-xs text-muted-foreground">
              {t("Optional. Up to 300 characters.")}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="warehouse-instructions">{t("Instructions")}</Label>
            <textarea
              id="warehouse-instructions"
              name="instructions"
              rows={3}
              maxLength={1000}
              defaultValue={warehouse?.instructions ?? ""}
              aria-describedby="warehouse-instructions-hint"
              className={textareaClass}
            />
            <p id="warehouse-instructions-hint" className="text-xs text-muted-foreground">
              {t("Optional. Up to 1000 characters, for example how to find the entrance.")}
            </p>
          </div>
          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-medium">{t("Map pin (optional)")}</legend>
            {(["latitude", "longitude"] as const).map((axis) => (
              <div key={axis} className="space-y-2">
                <Label htmlFor={`warehouse-${axis}`}>
                  {axis === "latitude" ? t("Latitude") : t("Longitude")}
                </Label>
                <Input
                  id={`warehouse-${axis}`}
                  name={axis}
                  dir="ltr"
                  inputMode="decimal"
                  autoComplete="off"
                  defaultValue={warehouse?.[axis] ?? ""}
                  aria-invalid={pinErrors[axis] ? true : undefined}
                  aria-describedby={pinErrors[axis] ? `warehouse-${axis}-error` : undefined}
                />
                {pinErrors[axis] && (
                  <p id={`warehouse-${axis}-error`} className="text-xs text-danger-foreground">
                    {t(pinErrors[axis])}
                  </p>
                )}
              </div>
            ))}
          </fieldset>
        </fieldset>
        {result && result.status !== "saved" && (
          <p
            role="alert"
            className="rounded-md border border-danger/25 bg-danger-subtle p-3 text-sm text-foreground"
          >
            {result.refusal
              ? refusalMessage(result.refusal, locale, t)
              : t(
                  warehouseWriteMessage(
                    result.status,
                    "save",
                    result.status === "conflict" && result.duplicateName === true,
                  ),
                )}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-3 border-t border-border pt-4">
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => dialog.current?.close()}
          >
            {t("Cancel")}
          </Button>
          <Button variant="primary" type="submit" disabled={locked}>
            {pending
              ? t("Saving...")
              : warehouse
                ? t("Save changes")
                : t("Add warehouse")}
          </Button>
        </div>
      </form>
    </dialog>
  );
}

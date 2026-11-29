"use client";
import { useCallback, useEffect, useId, useState } from "react";
import { unstable_rethrow } from "next/navigation";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { useLocale, type TranslationKey } from "@/lib/i18n";
import { readClient } from "@/lib/api/read.client";
import type { Scope } from "../operations-contract";
import { formatTrackingNumber, normalizeTrackingNumber, validTrackingEntry } from "@/lib/tracking-number";

type Props = {
  scope: Scope;
  kind: "merchants" | "drivers" | "zones" | "cities" | "warehouses" | "parcels";
  name: string;
  label: TranslationKey;
  placeholder: TranslationKey;
  initialValue?: string;
  initialLabel?: string;
  required?: boolean;
  query?: Record<string, string>;
  onChange?: (id: string) => void;
};
export function EntityCombobox(props: Props) {
  // Reset across identities/resources; changing search/selection never remounts the input.
  return (
    <ScopedEntityCombobox
      key={JSON.stringify([
        props.scope,
        props.kind,
        props.name,
      ])}
      {...props}
    />
  );
}
function ScopedEntityCombobox({
  scope,
  kind,
  name,
  label,
  placeholder,
  initialValue = "",
  initialLabel,
  required,
  query = {},
  onChange,
}: Props) {
  const { t, locale } = useLocale();
  const [trackingOnly, setTrackingOnly] = useState(false);
  const [trackingError, setTrackingError] = useState(false);
  const id = useId();
  const [selected, setSelected] = useState<ComboboxOption | null>(
    initialValue && initialLabel
      ? { value: initialValue, label: kind === "parcels" ? formatTrackingNumber(initialLabel) : initialLabel }
      : null,
  );
  const [unresolved, setUnresolved] = useState(
    Boolean(initialValue && !initialLabel),
  );
  const [failed, setFailed] = useState(false),
    [attempt, setAttempt] = useState(0);
  const queryKey = new URLSearchParams(query).toString();
  const load = useCallback(
    async (search: string, selectedId?: string) => {
      const invalid = trackingOnly && !validTrackingEntry(search);
      if (invalid) throw new Error("Invalid tracking entry");
      const result = await readClient("operations", scope, {
        resource: "lookups",
        query: {
          ...Object.fromEntries(new URLSearchParams(queryKey)),
          kind,
          search: kind === "parcels" && trackingOnly ? normalizeTrackingNumber(search) : search,
          ...(kind === "parcels" && trackingOnly ? { tracking: "true" } : {}),
          ...(selectedId ? { selected: selectedId } : {}),
        },
      });
      if (result.status !== "ready" || result.data.kind !== "lookups")
        throw new Error("Lookup unavailable");
      const option = (row: {
        id: string;
        label: string;
        detail: string;
      }): ComboboxOption => ({
        value: row.id,
        label: kind === "parcels" ? formatTrackingNumber(row.label) : row.label,
        ...(kind === "parcels" ? { labelDir: "ltr" as const } : {}),
        detail: row.detail,
      });
      return {
        items: result.data.items.map(option),
        selected: result.data.selected ? option(result.data.selected) : null,
      };
    },
    [scope, kind, queryKey, trackingOnly],
  );
  useEffect(() => {
    if (!initialValue || initialLabel) return;
    let active = true;
    void load("", initialValue)
      .then((result) => {
        if (active) {
          setSelected(result.selected);
          setUnresolved(false);
          setFailed(false);
        }
      })
      .catch((error) => {
        unstable_rethrow(error);
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [initialValue, initialLabel, load, attempt]);
  const search = useCallback(
    async (text: string) => (await load(text)).items,
    [load],
  );
  const invalidMessage = locale === "ar" ? "رقم التتبع غير صالح. تحقّق من الأرقام وأعد إدخاله؛ أو أدخل آخر أربعة أرقام." : "Invalid tracking number. Check the digits and enter it again, or enter the last four digits.";
  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id}>{t(label)}</Label>
      {kind === "parcels" && <Button variant="ghost" size="sm" aria-pressed={trackingOnly} onClick={() => { setTrackingOnly(value => !value); setTrackingError(false); }}>{locale === "ar" ? "البحث برقم التتبع فقط" : "Search by tracking number only"}</Button>}
      <Combobox
        id={id}
        name={name}
        label={t(label)}
        placeholder={t(placeholder)}
        value={selected}
        onChange={(option) => {
          setSelected(option);
          onChange?.(option?.value ?? "");
        }}
        search={search}
        required={required}
        disabled={unresolved}
        inputDir={kind === "parcels" && (trackingOnly || selected !== null) ? "ltr" : undefined}
        onDraftChange={text => setTrackingError(trackingOnly && !validTrackingEntry(text))}
        invalidMessage={trackingError ? invalidMessage : undefined}
        messages={trackingError ? { error: invalidMessage } : undefined}
      />
      {failed && (
        <div role="alert" className="text-sm text-danger-foreground">
          {t("Operations are temporarily unavailable. Try again.")}{" "}
          <Button
            variant="ghost"
            onClick={() => {
              setFailed(false);
              setAttempt((n) => n + 1);
            }}
          >
            {t("Try again")}
          </Button>
        </div>
      )}
    </div>
  );
}

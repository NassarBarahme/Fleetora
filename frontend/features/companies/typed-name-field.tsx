"use client";
import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale } from "@/lib/i18n";
import { typedNameCopy } from "./typed-confirmation";

/** Labelled text field for the typed company-name confirmation; the caller disables its confirm button until it matches. */
export function TypedNameField({ name, value, onChange, disabled }: { name: string; value: string; onChange: (value: string) => void; disabled?: boolean }) {
  const { locale } = useLocale(), ar = locale === "ar";
  const id = useId(), hintId = `${id}-hint`;
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{ar ? typedNameCopy.label[1] : typedNameCopy.label[0]}</Label>
      <p id={hintId} className="text-sm text-muted-foreground">{ar ? typedNameCopy.hint[1] : typedNameCopy.hint[0]} <bdi className="font-medium text-foreground">{name}</bdi></p>
      <Input id={id} value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled} autoComplete="off" spellCheck={false}
        aria-describedby={hintId} />
    </div>
  );
}

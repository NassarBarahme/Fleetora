"use client";
import type { ComponentProps } from "react";
import { DatePicker } from "./date-picker";

type Props = Pick<ComponentProps<"input">, "id" | "name" | "required" | "disabled" | "className" | "aria-describedby" | "aria-label"> & {
  type?: "date" | "datetime-local"; defaultValue?: string | number; min?: string | number; max?: string | number;
};
/** Compatibility entry point: every date field renders the shared DatePicker (UI-00). */
export function LocalizedDateInput({ id, name, type = "date", defaultValue, min, max, ...props }: Props) {
  return <DatePicker {...props} id={id ?? name ?? "date"} name={name ?? ""} withTime={type === "datetime-local"}
    defaultValue={defaultValue === undefined ? undefined : String(defaultValue)}
    min={min === undefined ? undefined : String(min)} max={max === undefined ? undefined : String(max)} />;
}

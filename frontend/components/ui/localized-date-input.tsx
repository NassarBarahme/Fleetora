"use client";
import type { ComponentProps } from "react";
import { DatePicker, DateTimePicker } from "./date-picker";

type Props = Pick<ComponentProps<"input">, "id" | "name" | "required" | "disabled" | "className" | "aria-describedby" | "aria-label"> & {
  type?: "date" | "datetime-local"; defaultValue?: string | number; min?: string | number; max?: string | number;
};
/** Compatibility entry point: dates render the shared DatePicker, date-times the DateTimePicker (UI-00, OD-34). */
export function LocalizedDateInput({ id, name, type = "date", defaultValue, min, max, ...props }: Props) {
  const shared = {
    ...props, id: id ?? name ?? "date", name: name ?? "",
    defaultValue: defaultValue === undefined ? undefined : String(defaultValue),
    min: min === undefined ? undefined : String(min), max: max === undefined ? undefined : String(max),
  };
  return type === "datetime-local" ? <DateTimePicker {...shared} /> : <DatePicker {...shared} />;
}

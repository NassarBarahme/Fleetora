"use client";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type ComponentProps, type ReactNode, type RefObject } from "react";
import { Popover } from "@base-ui/react/popover";
import { DayPicker, type Matcher } from "react-day-picker";
import { ar } from "react-day-picker/locale";
import { CalendarDays, X } from "lucide-react";
import { Input } from "./input";
import { useNarrow } from "./use-narrow";
import { clearFieldValidation } from "@/components/shared/form-validation-guard";
import { cn } from "@/lib/utils";
import { useLocale, type Locale } from "@/lib/i18n";
import {
  businessDateRangePresets, businessToday, businessWallTime, formatDate, latinDigits,
  parseDateInput, parseDateRangeInput, parseDateTimeInput, type DateRangePresetKey,
} from "@/lib/date-time";

/**
 * UI-00 DatePicker: the one date field for every feature (OD-21 typing and display,
 * OD-29 Hebron "today" and presets, OD-34 Hebron wall time for date-time values).
 */
const COPY = {
  en: {
    open: "Open calendar for", calendar: "Calendar for", clear: "Clear", close: "Close", time: "Time",
    invalidDate: (hint: string) => `Enter a valid date using ${hint}.`,
    invalidRange: "Enter a valid range using dd/MM/yyyy – dd/MM/yyyy.",
    between: (min: string, max: string) => `Choose a date between ${min} and ${max}.`,
    after: (min: string) => `Choose a date on or after ${min}.`,
    before: (max: string) => `Choose a date on or before ${max}.`,
    presets: { today: "Today", yesterday: "Yesterday", last7: "Last 7 days", thisMonth: "This month", lastMonth: "Last month" },
    presetGroup: "Quick ranges",
  },
  ar: {
    open: "فتح التقويم:", calendar: "تقويم:", clear: "مسح", close: "إغلاق", time: "الوقت",
    invalidDate: (hint: string) => `أدخل تاريخًا صحيحًا بالصيغة ${hint}.`,
    invalidRange: "أدخل نطاقًا صحيحًا بالصيغة dd/MM/yyyy – dd/MM/yyyy.",
    between: (min: string, max: string) => `اختر تاريخًا بين ${min} و${max}.`,
    after: (min: string) => `اختر تاريخًا في ${min} أو بعده.`,
    before: (max: string) => `اختر تاريخًا في ${max} أو قبله.`,
    presets: { today: "اليوم", yesterday: "أمس", last7: "آخر ٧ أيام", thisMonth: "هذا الشهر", lastMonth: "الشهر الماضي" },
    presetGroup: "نطاقات سريعة",
  },
} satisfies Record<Locale, unknown>;
const RANGE_SEPARATOR = " – ";
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

function toDate(iso: string) { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); }
function toIso(date: Date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; }
function period(hour: number, locale: Locale) { return hour < 12 ? locale === "ar" ? "ص" : "AM" : locale === "ar" ? "م" : "PM"; }
function timeText(hour: number, minute: number, locale: Locale) { return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${period(hour, locale)}`; }
function localizePeriod(text: string, locale: Locale) {
  return text.replace(/(AM|PM|ص|م)$/i, value => period(/^(AM|ص)$/i.test(value) ? 0 : 12, locale));
}
/** Display text for a stored date-time: instants show Hebron wall time; zone-less values are Hebron wall time already. */
function dateTimeDisplay(value: string, locale: Locale) {
  const wall = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(value)
    ? { date: value.slice(0, 10), hour: Number(value.slice(11, 13)), minute: Number(value.slice(14, 16)) }
    : businessWallTime(value);
  return wall ? `${formatDate(wall.date, locale)} ${timeText(wall.hour, wall.minute, locale)}` : "";
}
function boundsMessage(locale: Locale, min?: string, max?: string) {
  const copy = COPY[locale];
  if (min && max) return copy.between(formatDate(min, locale), formatDate(max, locale));
  return min ? copy.after(formatDate(min, locale)) : max ? copy.before(formatDate(max ?? "", locale)) : "";
}
function within(date: string, min?: string, max?: string) { return (!min || date >= min) && (!max || date <= max); }

/**
 * Focus opens the calendar only when the user tabbed into the field; programmatic
 * focus (e.g. FormValidationGuard moving to the first invalid field) never does.
 */
let keyboardNavigation = false;
if (typeof window !== "undefined") {
  window.addEventListener("keydown", event => { if (event.key === "Tab") keyboardNavigation = true; }, true);
  window.addEventListener("pointerdown", () => { keyboardNavigation = false; }, true);
}
/** The visible <label for=id> text names the calendar, sheet and buttons without changing call sites. */
function useFieldLabel(id: string) {
  return useSyncExternalStore(
    // Re-read once after mount: client-rendered forms insert the label in the same commit.
    callback => { const frame = requestAnimationFrame(callback); return () => cancelAnimationFrame(frame); },
    () => document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent?.trim() ?? "",
    () => "",
  );
}
function useFormReset(inputRef: RefObject<HTMLInputElement | null>, reset: () => void) {
  useEffect(() => {
    const form = inputRef.current?.form;
    form?.addEventListener("reset", reset);
    return () => form?.removeEventListener("reset", reset);
  }, [inputRef, reset]);
}

type FieldProps = {
  id: string; required?: boolean; disabled?: boolean; min?: string; max?: string; className?: string;
  "aria-describedby"?: string; "aria-label"?: string;
};

type ShellProps = FieldProps & {
  text: string; setText: (value: string) => void; valid: boolean; error: string; hint: string;
  hidden: ReactNode; calendar: (slot: { close: () => void; sheet: boolean }) => ReactNode;
};
/** Field, clear and calendar buttons, desktop popover and narrow bottom sheet. */
function PickerShell({ id, required, disabled, className, text, setText, valid, error, hint, hidden, calendar, ...aria }: ShellProps) {
  const { locale } = useLocale();
  const copy = COPY[locale];
  const label = useFieldLabel(id);
  const narrow = useNarrow();
  const hintId = useId(), titleId = useId();
  const inputRef = useRef<HTMLInputElement>(null), anchorRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null), popupRef = useRef<HTMLDivElement>(null), sheetRef = useRef<HTMLDialogElement>(null);
  const suppressFocusOpen = useRef(false);
  const [open, setOpen] = useState(false), [sheetOpen, setSheetOpen] = useState(false);
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  const show = (focusCalendar: boolean) => {
    if (disabled) return;
    if (narrow) { setSheetOpen(true); return; }
    setPortal(anchorRef.current?.closest("dialog") ?? document.body);
    setOpen(true);
    if (focusCalendar) requestAnimationFrame(() => { if (popupRef.current?.hasAttribute("data-open")) focusDay(popupRef.current); });
  };
  const close = useCallback(() => {
    if (sheetRef.current?.open) { sheetRef.current.close(); return; }
    suppressFocusOpen.current = true;
    setOpen(false);
    inputRef.current?.focus();
  }, []);
  useEffect(() => {
    const dialog = sheetRef.current;
    if (sheetOpen && dialog && !dialog.open) { dialog.showModal(); requestAnimationFrame(() => focusDay(dialog)); }
  }, [sheetOpen]);
  return <Popover.Root open={open && !narrow} modal={false} onOpenChange={(next, details) => {
    if (next) return;
    const target = details.event?.target;
    if (details.reason === "outside-press" && target instanceof Node && anchorRef.current?.contains(target)) return;
    if (details.reason === "escape-key") { close(); return; }
    setOpen(false);
  }}>
    <div ref={anchorRef} className="relative">
      <Input {...aria} ref={node => { inputRef.current = node; node?.setCustomValidity(valid ? "" : error); if (node && valid) clearFieldValidation(node); }} id={id} type="text"
        inputMode="numeric" dir="ltr" autoComplete="off" required={required} disabled={disabled} placeholder={hint}
        className={cn("pe-20", className)} value={localizePeriod(text, locale)} aria-invalid={text ? !valid : undefined}
        aria-describedby={[aria["aria-describedby"], hintId].filter(Boolean).join(" ")} aria-haspopup="dialog" aria-expanded={open || sheetOpen}
        onChange={event => { setText(latinDigits(event.target.value)); setOpen(false); }}
        onFocus={() => {
          if (suppressFocusOpen.current) { suppressFocusOpen.current = false; return; }
          if (!narrow && keyboardNavigation) show(false);
        }}
        onClick={() => { if (!narrow && !open) show(false); }}
        onKeyDown={event => {
          if (event.key === "ArrowDown" && !narrow) { event.preventDefault(); if (open) focusDay(popupRef.current); else show(true); }
          if (event.key === "Escape" && open) { event.preventDefault(); setOpen(false); }
        }}
        onBlur={event => {
          event.target.setCustomValidity(valid ? "" : error);
          const next = event.relatedTarget;
          if (next instanceof Node && (popupRef.current?.contains(next) || anchorRef.current?.contains(next))) return;
          setOpen(false);
        }}
        onInvalid={event => event.currentTarget.setCustomValidity(error)} />
      <div className="absolute inset-y-0 end-0 flex">
        {text && !disabled && <button type="button" aria-label={`${copy.clear} ${label}`.trim()} className={iconButton}
          onClick={() => { setText(""); suppressFocusOpen.current = true; inputRef.current?.focus(); }}>
          <X aria-hidden="true" className="size-4" /></button>}
        <button ref={buttonRef} type="button" disabled={disabled} aria-label={`${copy.open} ${label}`.trim()} aria-haspopup="dialog"
          className={iconButton} onClick={() => (open ? setOpen(false) : show(true))}>
          <CalendarDays aria-hidden="true" className="size-4" /></button>
      </div>
    </div>
    <span id={hintId} className="sr-only">{hint}</span>
    {hidden}
    <Popover.Portal container={portal}>
      <Popover.Positioner anchor={anchorRef} sideOffset={4} align="start" collisionPadding={8} className="z-[100]">
        <Popover.Popup ref={popupRef} initialFocus={false} finalFocus={inputRef} aria-label={`${copy.calendar} ${label}`.trim()}
          className="max-h-[var(--available-height)] overflow-y-auto rounded-lg border bg-surface p-3 text-foreground shadow-lg outline-none">
          <CalendarSlot render={calendar} close={close} sheet={false} />
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
    {narrow && <dialog ref={sheetRef} aria-labelledby={titleId} onClose={() => { setSheetOpen(false); buttonRef.current?.focus(); }}
      className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[90dvh] w-full max-w-none overflow-y-auto rounded-t-xl border bg-surface p-4 text-foreground shadow-lg backdrop:bg-sidebar-navy/55">
      {sheetOpen && <>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-base font-semibold text-brand-navy">{label}</h2>
          <button type="button" className={iconButton} aria-label={copy.close} onClick={() => sheetRef.current?.close()}><X aria-hidden="true" className="size-4" /></button>
        </div>
        <CalendarSlot render={calendar} close={close} sheet />
      </>}
    </dialog>}
  </Popover.Root>;
}
function CalendarSlot({ render, ...slot }: { render: ShellProps["calendar"]; close: () => void; sheet: boolean }) {
  return <>{render(slot)}</>;
}
const iconButton = "inline-flex size-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50";
function focusDay(container: HTMLElement | null) {
  container?.querySelector<HTMLButtonElement>('[role="grid"] button[tabindex="0"]')?.focus();
}

function Calendar({ children, ...props }: DistributiveOmit<ComponentProps<typeof DayPicker>, "locale" | "dir"> & { children?: ReactNode }) {
  const { locale } = useLocale();
  const dir = locale === "ar" ? "rtl" : "ltr";
  return <div data-slot="date-picker-calendar" dir={dir}>
    <DayPicker {...props} locale={locale === "ar" ? ar : undefined} dir={dir} numerals="latn" weekStartsOn={6}
      today={toDate(businessToday())} classNames={calendarClasses} />
    {children}
  </div>;
}
const calendarClasses = {
  root: "relative text-sm", months: "flex flex-col", month: "space-y-2",
  month_caption: "flex h-10 items-center justify-center px-10 font-semibold text-brand-navy", caption_label: "text-sm",
  nav: "absolute inset-x-0 top-0 flex justify-between",
  button_previous: "inline-flex size-10 items-center justify-center rounded-md text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50 rtl:[&_svg]:rotate-180",
  button_next: "inline-flex size-10 items-center justify-center rounded-md text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50 rtl:[&_svg]:rotate-180",
  chevron: "size-4 fill-current",
  month_grid: "w-full border-collapse", weekdays: "", weekday: "h-8 w-10 text-xs font-medium text-muted-foreground", week: "",
  day: "p-0 text-center",
  day_button: "inline-flex size-10 items-center justify-center rounded-md tabular-nums hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:text-muted-foreground disabled:line-through disabled:hover:bg-transparent",
  today: "[&>button]:border [&>button]:border-brand-navy [&>button]:font-semibold",
  selected: "[&>button]:bg-brand-navy [&>button]:text-sidebar-foreground [&>button:hover]:bg-brand-navy-hover",
  range_middle: "[&>button]:!bg-primary-subtle [&>button]:!text-foreground",
  range_start: "", range_end: "", outside: "text-muted-foreground", disabled: "", hidden: "invisible",
};
function bounds(min?: string, max?: string): Matcher[] {
  return [...(min ? [{ before: toDate(min) }] : []), ...(max ? [{ after: toDate(max) }] : [])];
}

type DateFieldProps = FieldProps & { name: string; defaultValue?: string; withTime?: boolean };
/** Single date (forms) or date-time; submits YYYY-MM-DD, or an exact instant for date-time (OD-34). */
export function DatePicker({ name, defaultValue = "", withTime = false, min, max, required, ...props }: DateFieldProps) {
  const { locale } = useLocale();
  const initial = useCallback(() => !defaultValue ? "" : withTime ? dateTimeDisplay(defaultValue, locale) : formatDate(defaultValue.slice(0, 10), locale), [defaultValue, withTime, locale]);
  const [text, setText] = useState(initial);
  const inputRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLInputElement>(null);
  const reset = useCallback(() => setText(initial()), [initial]);
  useFormReset(inputRef, reset);
  const hint = withTime ? `dd/MM/yyyy h:mm ${locale === "ar" ? "ص/م" : "AM/PM"}` : "dd/MM/yyyy";
  const value = withTime ? parseDateTimeInput(text) : parseDateInput(text);
  const day = withTime ? (value ? businessWallTime(value)?.date ?? "" : parseDateInput(text.split(/\s+/)[0] ?? "")) : value;
  const inBounds = !value || within(day, min, max);
  const valid = (!text && !required) || Boolean(value && inBounds);
  const error = value && !inBounds ? boundsMessage(locale, min, max) : COPY[locale].invalidDate(hint);
  const [datePart = "", ...timeParts] = text.split(/\s+/);
  return <span ref={node => { inputRef.current = node?.querySelector("input") ?? null; }} className="contents">
    <PickerShell {...props} required={required} min={min} max={max} text={text} setText={setText} valid={valid} error={error} hint={hint}
      hidden={<input type="hidden" name={name} value={valid ? value : ""} disabled={props.disabled} />}
      calendar={({ close, sheet }) => <Calendar mode="single" selected={day ? toDate(day) : undefined} defaultMonth={toDate(day || businessToday())}
        disabled={bounds(min, max)} autoFocus={sheet} onSelect={(_, picked) => {
          const date = formatDate(toIso(picked), locale);
          if (!withTime) { setText(date); close(); return; }
          setText([date, ...timeParts].join(" "));
          requestAnimationFrame(() => timeRef.current?.focus());
        }}>
        {withTime && <TimeField key={timeParts.join(" ")} inputRef={timeRef} initial={timeParts.join(" ")} onCommit={(time, done) => {
          setText([parseDateInput(datePart) ? datePart : "", time].filter(Boolean).join(" "));
          if (done) close();
        }} />}
      </Calendar>} />
  </span>;
}
function TimeField({ inputRef, initial, onCommit }: { inputRef: RefObject<HTMLInputElement | null>; initial: string; onCommit: (time: string, done: boolean) => void }) {
  const { locale } = useLocale();
  const id = useId();
  const [time, setTime] = useState(initial);
  return <div className="mt-3 space-y-1.5 border-t pt-3">
    <label htmlFor={id} className="text-sm font-medium">{COPY[locale].time}</label>
    <Input ref={inputRef} id={id} type="text" dir="ltr" inputMode="text" autoComplete="off" placeholder={`h:mm ${locale === "ar" ? "ص/م" : "AM/PM"}`}
      value={localizePeriod(time, locale)} onChange={event => setTime(latinDigits(event.target.value))}
      onBlur={() => onCommit(time.trim(), false)}
      onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); onCommit(time.trim(), true); } }} />
  </div>;
}

type RangeProps = FieldProps & {
  fromName: string; toName: string; defaultFrom?: string; defaultTo?: string;
  /** Called with ISO dates when the field holds a new valid range ("" when cleared), for auto-applied filters. */
  onValueChange?: (from: string, to: string) => void;
};
/** One field for from/to filters: pick start then end, or a Hebron-day preset (OD-29). */
export function DateRangePicker({ fromName, toName, defaultFrom = "", defaultTo = "", min, max, required, onValueChange, ...props }: RangeProps) {
  const { locale } = useLocale();
  const copy = COPY[locale];
  const format = useCallback((from: string, to: string) => !from && !to ? "" : `${formatDate(from || to, locale)}${RANGE_SEPARATOR}${formatDate(to || from, locale)}`, [locale]);
  const initial = useCallback(() => format(defaultFrom.slice(0, 10), defaultTo.slice(0, 10)), [format, defaultFrom, defaultTo]);
  const [text, setText] = useState(initial);
  const [start, setStart] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const reset = useCallback(() => { setText(initial()); setStart(null); }, [initial]);
  useFormReset(inputRef, reset);
  const range = parseDateRangeInput(text);
  const inBounds = !range?.from || (within(range.from, min, max) && within(range.to, min, max));
  const valid = Boolean(range && inBounds && (range.from || !required));
  const error = range && !inBounds ? boundsMessage(locale, min, max) : copy.invalidRange;
  const hint = `dd/MM/yyyy${RANGE_SEPARATOR}dd/MM/yyyy`;
  const selected = start ? { from: toDate(start), to: undefined } : range?.from ? { from: toDate(range.from), to: toDate(range.to) } : undefined;
  const committed = valid && !start ? `${range?.from ?? ""}|${range?.to ?? ""}` : null;
  const notified = useRef(`${defaultFrom.slice(0, 10)}|${defaultTo.slice(0, 10)}`);
  useEffect(() => {
    if (!onValueChange || committed === null || committed === notified.current) return;
    notified.current = committed;
    const [from, to] = committed.split("|");
    onValueChange(from, to);
  }, [committed, onValueChange]);
  return <span ref={node => { inputRef.current = node?.querySelector("input") ?? null; }} className="contents">
    <PickerShell {...props} required={required} min={min} max={max} text={text} setText={value => { setStart(null); setText(value); }}
      valid={valid} error={error} hint={hint}
      hidden={<>
        <input type="hidden" name={fromName} value={valid ? range?.from ?? "" : ""} disabled={props.disabled} />
        <input type="hidden" name={toName} value={valid ? range?.to ?? "" : ""} disabled={props.disabled} />
      </>}
      calendar={({ close, sheet }) => <Calendar mode="range" selected={selected} defaultMonth={toDate(start || range?.from || businessToday())}
        disabled={bounds(min, max)} autoFocus={sheet} onSelect={(_, picked) => {
          const day = toIso(picked);
          if (!start || day < start) { setStart(day); setText(format(day, "").replace(/ – .*$/, RANGE_SEPARATOR.trimEnd())); return; }
          setStart(null); setText(format(start, day)); close();
        }}>
        <div role="group" aria-label={copy.presetGroup} className="mt-3 flex flex-wrap gap-2 border-t pt-3">
          {businessDateRangePresets().filter(preset => within(preset.from, min, max) && within(preset.to, min, max)).map(preset =>
            <button key={preset.key} type="button" className="min-h-10 rounded-md border border-control-border bg-surface px-3 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              onClick={() => { setStart(null); setText(format(preset.from, preset.to)); close(); }}>
              {copy.presets[preset.key satisfies DateRangePresetKey]}
            </button>)}
        </div>
      </Calendar>} />
  </span>;
}

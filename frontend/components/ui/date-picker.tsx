"use client";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type ComponentProps, type ReactNode, type RefObject } from "react";
import { Popover } from "@base-ui/react/popover";
import { DayPicker, type Matcher } from "react-day-picker";
import { ar } from "react-day-picker/locale";
import { CalendarDays, Clock, X } from "lucide-react";
import { Input } from "./input";
import { useNarrow } from "./use-narrow";
import { clearFieldValidation } from "@/components/shared/form-validation-guard";
import { cn } from "@/lib/utils";
import { useLocale, type Locale } from "@/lib/i18n";
import {
  businessDateRangePresets, businessToday, businessWallTime, businessWallTimeToIso, formatClock, formatDate,
  latinDigits, parseDateInput, parseDateRangeInput, parseTimeInput, timeSteps, type DateRangePresetKey,
} from "@/lib/date-time";

/**
 * UI-00 DatePicker / TimePicker: the one date and time fields for every feature
 * (OD-21 typing and display, OD-29 Hebron "today" and presets, OD-34 Hebron wall time).
 */
const COPY = {
  en: {
    pickDate: "Pick a date", pickTime: "Pick a time", pickRange: "Pick a date range",
    openCalendar: "Open calendar for", openTimes: "Open time list for", calendar: "Calendar for", times: "Times for",
    timeFor: "Time for", clear: "Clear", close: "Close", presetGroup: "Quick ranges",
    dateHint: "Type the date as day/month/year, for example 28/11/2026.",
    timeHint: "Type the time as hour:minutes AM or PM, for example 9:30 AM.",
    rangeHint: "Type two dates as day/month/year – day/month/year.",
    invalidDate: "Enter a valid date using dd/MM/yyyy.",
    invalidTime: "Enter a valid time, for example 9:30 AM.",
    invalidRange: "Enter a valid range using dd/MM/yyyy – dd/MM/yyyy.",
    dateForTime: "Choose a date for this time.", timeForDate: "Choose a time for this date.",
    endAfterStart: "The end must be after the start.",
    between: (min: string, max: string) => `Choose a date between ${min} and ${max}.`,
    after: (min: string) => `Choose a date on or after ${min}.`,
    before: (max: string) => `Choose a date on or before ${max}.`,
    presets: { today: "Today", yesterday: "Yesterday", last7: "Last 7 days", thisMonth: "This month", lastMonth: "Last month" },
  },
  ar: {
    pickDate: "اختر التاريخ", pickTime: "اختر الوقت", pickRange: "اختر الفترة",
    openCalendar: "فتح التقويم:", openTimes: "فتح قائمة الأوقات:", calendar: "تقويم:", times: "أوقات:",
    timeFor: "وقت:", clear: "مسح", close: "إغلاق", presetGroup: "نطاقات سريعة",
    dateHint: "اكتب التاريخ بالترتيب يوم/شهر/سنة، مثل 28/11/2026.",
    timeHint: "اكتب الوقت بالساعة:الدقائق ثم ص أو م، مثل 9:30 ص.",
    rangeHint: "اكتب تاريخين بالترتيب يوم/شهر/سنة – يوم/شهر/سنة.",
    invalidDate: "أدخل تاريخًا صحيحًا بالصيغة dd/MM/yyyy.",
    invalidTime: "أدخل وقتًا صحيحًا، مثل 9:30 ص.",
    invalidRange: "أدخل نطاقًا صحيحًا بالصيغة dd/MM/yyyy – dd/MM/yyyy.",
    dateForTime: "اختر تاريخًا لهذا الوقت.", timeForDate: "اختر وقتًا لهذا التاريخ.",
    endAfterStart: "يجب أن تكون النهاية بعد البداية.",
    between: (min: string, max: string) => `اختر تاريخًا بين ${min} و${max}.`,
    after: (min: string) => `اختر تاريخًا في ${min} أو بعده.`,
    before: (max: string) => `اختر تاريخًا في ${max} أو قبله.`,
    presets: { today: "اليوم", yesterday: "أمس", last7: "آخر ٧ أيام", thisMonth: "هذا الشهر", lastMonth: "الشهر الماضي" },
  },
} satisfies Record<Locale, unknown>;
const RANGE_SEPARATOR = " – ";
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

function toDate(iso: string) { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); }
function toIso(date: Date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; }
function localizePeriod(text: string, locale: Locale) {
  return text.replace(/(AM|PM|ص|م)$/i, value => (/^(AM|ص)$/i.test(value) ? locale === "ar" ? "ص" : "AM" : locale === "ar" ? "م" : "PM"));
}
/** Hebron wall-clock parts of a stored value: instants convert; zone-less values already are Hebron wall time. */
function wallParts(value: string) {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(value)
    ? { date: value.slice(0, 10), hour: Number(value.slice(11, 13)), minute: Number(value.slice(14, 16)) }
    : businessWallTime(value);
}
function boundsMessage(locale: Locale, min?: string, max?: string) {
  const copy = COPY[locale];
  if (min && max) return copy.between(formatDate(min, locale), formatDate(max, locale));
  return min ? copy.after(formatDate(min, locale)) : max ? copy.before(formatDate(max, locale)) : "";
}
function within(date: string, min?: string, max?: string) { return (!min || date >= min) && (!max || date <= max); }

/**
 * Focus opens a popup only when the user tabbed into the field; programmatic
 * focus (e.g. FormValidationGuard moving to the first invalid field) never does.
 */
let keyboardNavigation = false;
if (typeof window !== "undefined") {
  window.addEventListener("keydown", event => { if (event.key === "Tab") keyboardNavigation = true; }, true);
  window.addEventListener("pointerdown", () => { keyboardNavigation = false; }, true);
}
/** The visible <label for=id> text names popups and buttons without changing call sites. */
function useFieldLabel(id: string) {
  return useSyncExternalStore(
    // Re-read once after mount: client-rendered forms insert the label in the same commit.
    callback => { const frame = requestAnimationFrame(callback); return () => cancelAnimationFrame(frame); },
    () => document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent?.trim() ?? "",
    () => "",
  );
}
function useFormReset(fieldRef: RefObject<HTMLElement | null>, reset: () => void) {
  useEffect(() => {
    const form = fieldRef.current?.closest("form");
    form?.addEventListener("reset", reset);
    return () => form?.removeEventListener("reset", reset);
  }, [fieldRef, reset]);
}

type FieldProps = {
  id: string; required?: boolean; disabled?: boolean; min?: string; max?: string; className?: string;
  "aria-describedby"?: string; "aria-label"?: string;
};
type Slot = { close: () => void; sheet: boolean };
type ShellProps = Omit<FieldProps, "min" | "max"> & {
  text: string; setText: (value: string) => void; valid: boolean; error: string; placeholder: string; hint: string;
  icon: ReactNode; openLabel: string; popupLabel: string; sheetTitle: string; focusSelector: string;
  hidden?: ReactNode; content: (slot: Slot) => ReactNode;
  /** Names buttons and popups when the field has no <label for> (e.g. the time half). */
  subject?: string;
};
/**
 * Field, clear and open buttons, desktop popover and narrow bottom sheet. Buttons sit on the
 * locale's end side with matching physical padding; the value is LTR, the empty placeholder follows the locale.
 */
function PickerShell({ id, required, disabled, className, text, setText, valid, error, placeholder, hint, icon, openLabel, popupLabel, sheetTitle, focusSelector, hidden, content, subject, ...aria }: ShellProps) {
  const { locale } = useLocale();
  const copy = COPY[locale];
  const fieldLabel = useFieldLabel(id);
  const label = subject ?? fieldLabel;
  const narrow = useNarrow();
  const rtl = locale === "ar";
  const hintId = useId(), titleId = useId();
  const inputRef = useRef<HTMLInputElement>(null), anchorRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null), popupRef = useRef<HTMLDivElement>(null), sheetRef = useRef<HTMLDialogElement>(null);
  const suppressFocusOpen = useRef(false);
  const [open, setOpen] = useState(false), [sheetOpen, setSheetOpen] = useState(false);
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  const focusTarget = (container: HTMLElement | null) => container?.querySelector<HTMLElement>(focusSelector)?.focus();
  const show = (focusPopup: boolean) => {
    if (disabled) return;
    if (narrow) { setSheetOpen(true); return; }
    setPortal(anchorRef.current?.closest("dialog") ?? document.body);
    setOpen(true);
    if (focusPopup) requestAnimationFrame(() => { if (popupRef.current?.hasAttribute("data-open")) focusTarget(popupRef.current); });
  };
  const close = useCallback(() => {
    if (sheetRef.current?.open) { sheetRef.current.close(); return; }
    suppressFocusOpen.current = true;
    setOpen(false);
    inputRef.current?.focus();
  }, []);
  useEffect(() => {
    const dialog = sheetRef.current;
    if (sheetOpen && dialog && !dialog.open) { dialog.showModal(); requestAnimationFrame(() => dialog.querySelector<HTMLElement>(focusSelector)?.focus()); }
  }, [sheetOpen, focusSelector]);
  const buttons = (text && !disabled ? 2 : 1);
  return <Popover.Root open={open && !narrow} modal={false} onOpenChange={(next, details) => {
    if (next) return;
    const target = details.event?.target;
    if (details.reason === "outside-press" && target instanceof Node && anchorRef.current?.contains(target)) return;
    if (details.reason === "escape-key") { close(); return; }
    setOpen(false);
  }}>
    <div ref={anchorRef} className="relative min-w-0">
      <Input {...aria} ref={node => { inputRef.current = node; node?.setCustomValidity(valid ? "" : error); if (node && valid) clearFieldValidation(node); }}
        id={id} type="text" inputMode="numeric" autoComplete="off" required={required} disabled={disabled}
        // Value digits read LTR; the localized placeholder keeps the page direction while empty.
        dir={text ? "ltr" : rtl ? "rtl" : "ltr"} placeholder={placeholder}
        className={cn(rtl ? "text-right pr-3" : "text-left pl-3", rtl ? buttons === 2 ? "pl-20" : "pl-11" : buttons === 2 ? "pr-20" : "pr-11", "tabular-nums", className)}
        value={localizePeriod(text, locale)} aria-invalid={text ? !valid : undefined}
        aria-describedby={[aria["aria-describedby"], hintId].filter(Boolean).join(" ")} aria-haspopup="dialog" aria-expanded={open || sheetOpen}
        onChange={event => { setText(latinDigits(event.target.value)); setOpen(false); }}
        onFocus={() => {
          if (suppressFocusOpen.current) { suppressFocusOpen.current = false; return; }
          if (!narrow && keyboardNavigation) show(false);
        }}
        onClick={() => { if (!narrow && !open) show(false); }}
        onKeyDown={event => {
          if (event.key === "ArrowDown" && !narrow) { event.preventDefault(); if (open) focusTarget(popupRef.current); else show(true); }
          if (event.key === "Escape" && open) { event.preventDefault(); setOpen(false); }
        }}
        onBlur={event => {
          event.target.setCustomValidity(valid ? "" : error);
          const next = event.relatedTarget;
          if (next instanceof Node && (popupRef.current?.contains(next) || anchorRef.current?.contains(next))) return;
          setOpen(false);
        }}
        onInvalid={event => event.currentTarget.setCustomValidity(error)} />
      <div className="absolute inset-y-0 end-0 flex items-center">
        {text && !disabled && <button type="button" aria-label={`${copy.clear} ${label}`.trim()} className={iconButton}
          onClick={() => { setText(""); suppressFocusOpen.current = true; inputRef.current?.focus(); }}>
          <X aria-hidden="true" className="size-4" /></button>}
        <button ref={buttonRef} type="button" disabled={disabled} aria-label={`${openLabel} ${label}`.trim()} aria-haspopup="dialog"
          className={iconButton} onClick={() => (open ? setOpen(false) : show(true))}>{icon}</button>
      </div>
    </div>
    <span id={hintId} className="sr-only">{hint}</span>
    {hidden}
    <Popover.Portal container={portal}>
      {/* Inside a modal <dialog> (its scroll container) a fixed popup is not clipped and does not scroll the dialog. */}
      <Popover.Positioner anchor={anchorRef} sideOffset={4} align="start" collisionPadding={8} className="z-[100]"
        positionMethod={portal instanceof HTMLDialogElement ? "fixed" : "absolute"}>
        <Popover.Popup ref={popupRef} initialFocus={false} finalFocus={inputRef} aria-label={`${popupLabel} ${label}`.trim()}
          className="max-h-[var(--available-height)] min-w-[var(--anchor-width)] overflow-y-auto rounded-lg border bg-surface p-3 text-foreground shadow-lg outline-none">
          <ContentSlot render={content} close={close} sheet={false} />
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
    {narrow && <dialog ref={sheetRef} aria-labelledby={titleId} onClose={() => { setSheetOpen(false); buttonRef.current?.focus(); }}
      className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[90dvh] w-full max-w-none overflow-y-auto rounded-t-xl border bg-surface p-4 text-foreground shadow-lg backdrop:bg-sidebar-navy/55">
      {sheetOpen && <>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-base font-semibold text-brand-navy">{sheetTitle || label}</h2>
          <button type="button" className={iconButton} aria-label={copy.close} onClick={() => sheetRef.current?.close()}><X aria-hidden="true" className="size-4" /></button>
        </div>
        <ContentSlot render={content} close={close} sheet />
      </>}
    </dialog>}
  </Popover.Root>;
}
function ContentSlot({ render, ...slot }: { render: ShellProps["content"] } & Slot) {
  return <>{render(slot)}</>;
}
const iconButton = "inline-flex size-10 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50";
const DAY_FOCUS = '[role="grid"] button[tabindex="0"]';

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

type DateFieldProps = FieldProps & {
  name?: string; defaultValue?: string;
  /** Controlled text for composite fields (DateTimePicker). */
  text?: string; onTextChange?: (text: string) => void; errorOverride?: string;
};
/** Single calendar date for forms; submits YYYY-MM-DD under `name`. */
export function DatePicker({ name, defaultValue = "", min, max, required, text: controlled, onTextChange, errorOverride, ...props }: DateFieldProps) {
  const { locale } = useLocale();
  const copy = COPY[locale];
  const initial = useCallback(() => (defaultValue ? formatDate(defaultValue.slice(0, 10), locale) : ""), [defaultValue, locale]);
  const [own, setOwn] = useState(initial);
  const text = controlled ?? own;
  const setText = onTextChange ?? setOwn;
  const fieldRef = useRef<HTMLSpanElement>(null);
  const reset = useCallback(() => { if (controlled === undefined) setOwn(initial()); }, [controlled, initial]);
  useFormReset(fieldRef, reset);
  const value = parseDateInput(text);
  const inBounds = !value || within(value, min, max);
  const valid = !errorOverride && ((!text && !required) || Boolean(value && inBounds));
  const error = errorOverride || (value && !inBounds ? boundsMessage(locale, min, max) : copy.invalidDate);
  return <span ref={fieldRef} className="contents">
    <PickerShell {...props} required={required} text={text} setText={setText} valid={valid} error={error}
      placeholder={copy.pickDate} hint={copy.dateHint} icon={<CalendarDays aria-hidden="true" className="size-4" />}
      openLabel={copy.openCalendar} popupLabel={copy.calendar} sheetTitle="" focusSelector={DAY_FOCUS}
      hidden={name ? <input type="hidden" name={name} value={valid ? value : ""} disabled={props.disabled} /> : null}
      content={({ close, sheet }) => <Calendar mode="single" selected={value ? toDate(value) : undefined} defaultMonth={toDate(value || businessToday())}
        disabled={bounds(min, max)} autoFocus={sheet} onSelect={(_, picked) => { setText(formatDate(toIso(picked), locale)); close(); }} />} />
  </span>;
}

type TimeFieldProps = Omit<FieldProps, "min" | "max"> & { text: string; onTextChange: (text: string) => void; errorOverride?: string; nameFor: string };
const STEPS = timeSteps(15);
/** Time of day: 15-minute list plus typing, 12-hour AM/PM or ص/م, Latin digits. */
export function TimePicker({ text, onTextChange, errorOverride, required, nameFor, ...props }: TimeFieldProps) {
  const { locale } = useLocale();
  const copy = COPY[locale];
  const parsed = parseTimeInput(text);
  const valid = !errorOverride && ((!text && !required) || Boolean(parsed));
  const error = errorOverride || copy.invalidTime;
  const current = parsed ? parsed.hour * 60 + parsed.minute : null;
  // Opening scrolls to the chosen time, or to the next step from 9:00 AM.
  const anchorIndex = Math.max(0, STEPS.findIndex(step => step.hour * 60 + step.minute >= (current ?? 9 * 60)));
  return <PickerShell {...props} aria-label={`${copy.timeFor} ${nameFor}`.trim()} subject={nameFor} required={required} text={text} setText={onTextChange}
    valid={valid} error={error} placeholder={copy.pickTime} hint={copy.timeHint} icon={<Clock aria-hidden="true" className="size-4" />}
    openLabel={copy.openTimes} popupLabel={copy.times} sheetTitle={`${copy.timeFor} ${nameFor}`.trim()} focusSelector='[role="option"][tabindex="0"]'
    content={({ close }) => <TimeList anchorIndex={anchorIndex} current={current} label={`${copy.times} ${nameFor}`.trim()}
      onPick={step => { onTextChange(formatClock(step.hour, step.minute, locale)); close(); }} />} />;
}
function TimeList({ anchorIndex, current, label, onPick }: { anchorIndex: number; current: number | null; label: string; onPick: (step: { hour: number; minute: number }) => void }) {
  const { locale } = useLocale();
  const [active, setActive] = useState(anchorIndex);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => { listRef.current?.querySelector<HTMLElement>('[tabindex="0"]')?.scrollIntoView({ block: "center" }); }, []);
  const move = (index: number) => {
    const next = Math.min(STEPS.length - 1, Math.max(0, index));
    setActive(next);
    requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-index="${next}"]`)?.focus());
  };
  return <div ref={listRef} role="listbox" aria-label={label} dir="ltr" className="max-h-64 min-w-36 overflow-y-auto"
    onKeyDown={event => {
      const keys: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: 4, PageUp: -4 };
      if (event.key in keys) { event.preventDefault(); move(active + keys[event.key]); }
      if (event.key === "Home") { event.preventDefault(); move(0); }
      if (event.key === "End") { event.preventDefault(); move(STEPS.length - 1); }
    }}>
    {STEPS.map((step, index) => {
      const selected = current === step.hour * 60 + step.minute;
      return <div key={index} role="option" data-index={index} tabIndex={index === active ? 0 : -1} aria-selected={selected}
        className={cn("flex min-h-10 cursor-pointer items-center rounded-md px-3 text-sm tabular-nums outline-none hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
          selected && "bg-brand-navy text-sidebar-foreground hover:bg-brand-navy-hover")}
        onClick={() => onPick(step)}
        onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onPick(step); } }}>
        {formatClock(step.hour, step.minute, locale)}
      </div>;
    })}
  </div>;
}

type DateTimeProps = FieldProps & {
  name: string; defaultValue?: string;
  /** Window end: this field's instant must be after `after` (another field's instant). */
  after?: string;
  onValueChange?: (iso: string) => void;
};
/**
 * OD-34 date and time as two aligned controls; submits the exact instant of the
 * Asia/Hebron wall time under `name`, only when both halves are valid.
 */
export function DateTimePicker({ id, name, defaultValue = "", required, min, max, after, onValueChange, disabled, className, ...aria }: DateTimeProps) {
  const { locale } = useLocale();
  const copy = COPY[locale];
  const label = useFieldLabel(id);
  const initial = useCallback(() => {
    const wall = defaultValue ? wallParts(defaultValue) : null;
    return wall ? { date: formatDate(wall.date, locale), time: formatClock(wall.hour, wall.minute, locale) } : { date: "", time: "" };
  }, [defaultValue, locale]);
  const [parts, setParts] = useState(initial);
  const fieldRef = useRef<HTMLDivElement>(null);
  const reset = useCallback(() => setParts(initial()), [initial]);
  useFormReset(fieldRef, reset);
  const date = parseDateInput(parts.date), time = parseTimeInput(parts.time);
  const iso = date && time && within(date, min, max) ? businessWallTimeToIso(date, time.hour, time.minute) : "";
  // Missing halves: a time needs a date; a date needs a time (always, since half an instant cannot be saved).
  const dateError = parts.time && !parts.date ? copy.dateForTime : undefined;
  const timeError = parts.date && !parts.time ? copy.timeForDate
    : iso && after && iso <= after ? copy.endAfterStart : undefined;
  const value = iso && !timeError ? iso : "";
  useEffect(() => { onValueChange?.(value); }, [value, onValueChange]);
  return <div ref={fieldRef} className="@container min-w-0">
    <div className="grid gap-2 @sm:grid-cols-[minmax(0,1fr)_11rem]">
      <DatePicker {...aria} id={id} required={required} disabled={disabled} className={className} min={min} max={max}
        text={parts.date} onTextChange={text => setParts(current => ({ ...current, date: text }))} errorOverride={dateError} />
      <TimePicker id={`${id}-time`} nameFor={label} required={required} disabled={disabled}
        text={parts.time} onTextChange={text => setParts(current => ({ ...current, time: text }))} errorOverride={timeError} />
    </div>
    <input type="hidden" name={name} value={value} disabled={disabled} />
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
  const fieldRef = useRef<HTMLSpanElement>(null);
  const reset = useCallback(() => { setText(initial()); setStart(null); }, [initial]);
  useFormReset(fieldRef, reset);
  const range = parseDateRangeInput(text);
  const inBounds = !range?.from || (within(range.from, min, max) && within(range.to, min, max));
  const valid = Boolean(range && inBounds && (range.from || !required));
  const error = range && !inBounds ? boundsMessage(locale, min, max) : copy.invalidRange;
  const selected = start ? { from: toDate(start), to: undefined } : range?.from ? { from: toDate(range.from), to: toDate(range.to) } : undefined;
  const committed = valid && !start ? `${range?.from ?? ""}|${range?.to ?? ""}` : null;
  const notified = useRef(`${defaultFrom.slice(0, 10)}|${defaultTo.slice(0, 10)}`);
  useEffect(() => {
    if (!onValueChange || committed === null || committed === notified.current) return;
    notified.current = committed;
    const [from, to] = committed.split("|");
    onValueChange(from, to);
  }, [committed, onValueChange]);
  return <span ref={fieldRef} className="contents">
    <PickerShell {...props} required={required} text={text} setText={value => { setStart(null); setText(value); }}
      valid={valid} error={error} placeholder={copy.pickRange} hint={copy.rangeHint} icon={<CalendarDays aria-hidden="true" className="size-4" />}
      openLabel={copy.openCalendar} popupLabel={copy.calendar} sheetTitle="" focusSelector={DAY_FOCUS}
      hidden={<>
        <input type="hidden" name={fromName} value={valid ? range?.from ?? "" : ""} disabled={props.disabled} />
        <input type="hidden" name={toName} value={valid ? range?.to ?? "" : ""} disabled={props.disabled} />
      </>}
      content={({ close, sheet }) => <Calendar mode="range" selected={selected} defaultMonth={toDate(start || range?.from || businessToday())}
        disabled={bounds(min, max)} autoFocus={sheet} onSelect={(_, picked) => {
          const day = toIso(picked);
          if (!start || day < start) { setStart(day); setText(`${formatDate(day, locale)}${RANGE_SEPARATOR.trimEnd()}`); return; }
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

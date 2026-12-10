"use client";

// Adapted from @shadcn/combobox, retrieved through shadcn MCP.
import { Combobox as Primitive } from "@base-ui/react/combobox";
import { Check, X } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocale } from "@/lib/i18n";

export type ComboboxOption = {
  value: string;
  label: string;
  detail?: string;
  labelDir?: "ltr";
  /** Heading shown above the first option of each run of the same group (grouped searches). */
  group?: string;
};
type Props = {
  id: string;
  name?: string;
  label: string;
  placeholder: string;
  value: ComboboxOption | null;
  onChange: (value: ComboboxOption | null) => void;
  search: (query: string) => Promise<ComboboxOption[]>;
  required?: boolean;
  disabled?: boolean;
  locale?: "ar" | "en";
  inputDir?: "ltr";
  invalidMessage?: string;
  onDraftChange?: (value: string) => void;
  /** Status copy for lookups that are not operations records. */
  messages?: { loading?: string; empty?: string; error?: string };
  /** Shown instead of "no results" while the typed text is shorter than `minLength` (searches that wait for more input). */
  hint?: { message: string; minLength: number };
  /** Decorative icon at the start of the field. */
  startIcon?: ReactNode;
};

/** One editable field. Filtering is supplied by the server, never the current page. */
export function Combobox({
  id,
  name,
  label,
  placeholder,
  value,
  onChange,
  search,
  required,
  disabled,
  locale: language,
  messages,
  inputDir,
  invalidMessage,
  onDraftChange,
  hint,
  startIcon,
}: Props) {
  const { locale, t } = useLocale();
  const dir = (language ?? locale) === "ar" ? "rtl" : "ltr";
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<string | null>(null);
  const [items, setItems] = useState<ComboboxOption[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const generation = useRef(0);
  const hidden = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(
    null,
  );
  useEffect(() => {
    // Shown by FormValidationGuard instead of a native bubble.
    input.current?.setCustomValidity(invalidMessage ?? (required && !value ? (dir === "rtl" ? "اختر خيارًا من القائمة." : "Choose an option from the list.") : ""));
  }, [required, value, dir, invalidMessage]);
  useEffect(() => {
    if (!open) return;
    let active = true;
    const current = ++generation.current;
    const timer = setTimeout(
      () => {
        void search(query)
          .then((result) => {
            if (!active || current !== generation.current) return;
            setItems(result.slice(0, query.trim() ? 20 : 10));
            setStatus("ready");
          })
          .catch(() => {
            if (active && current === generation.current) {
              setItems([]);
              setStatus("error");
            }
          });
      },
      query ? 250 : 0,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open, query, search]);
  const choose = (option: ComboboxOption | null) => {
    onDraftChange?.(option?.label ?? "");
    setDraft(null);
    // Native form listeners (e.g. live price quote) must observe the chosen ID.
    if (hidden.current) {
      hidden.current.value = option?.value ?? "";
      hidden.current.dispatchEvent(new Event("input", { bubbles: true }));
      hidden.current.dispatchEvent(new Event("change", { bubbles: true }));
    }
    onChange(option);
  };
  return (
    <Primitive.Root<ComboboxOption>
      items={items}
      value={value}
      inputValue={draft ?? value?.label ?? ""}
      filter={null}
      autoHighlight
      onValueChange={(option, details) => {
        if (details.reason === "input-change" || details.reason === "input-clear") return;
        choose(option);
      }}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next)
          setPortalContainer(
            anchor.current?.closest("dialog") ?? document.body,
          );
        if (next) {
          setStatus("loading");
          setItems([]);
        } else { setQuery(""); setDraft(null); onDraftChange?.(value?.label ?? ""); }
      }}
      onInputValueChange={(text, details) => {
        if (details.reason === "input-change" || details.reason === "input-clear") {
          onDraftChange?.(text);
          generation.current++;
          setDraft(text);
          setQuery(text);
          setStatus("loading");
          setItems([]);
        }
      }}
      isItemEqualToValue={(a, b) => a.value === b.value}
      required={required}
      disabled={disabled}
    >
      <input
        ref={hidden}
        type="hidden"
        name={name}
        value={value?.value ?? ""}
      />
      <div ref={anchor} className="relative min-w-0" dir={dir}>
        {startIcon && <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 start-3 flex items-center text-muted-foreground">{startIcon}</span>}
        <Primitive.Input
          aria-invalid={Boolean(invalidMessage)}
          dir={inputDir}
          ref={input}
          id={id}
          aria-label={label}
          placeholder={placeholder}
          maxLength={100}
          onFocus={() => {
            if (!open) {
              setPortalContainer(
                anchor.current?.closest("dialog") ?? document.body,
              );
              setOpen(true);
              setQuery("");
              setStatus("loading");
            }
          }}
          className={`min-h-10 w-full rounded-md border border-[var(--control-border)] bg-surface py-2 ${startIcon ? "ps-9" : "ps-3"} pe-10 text-start text-sm focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50`}
        />
        {value && (
          <Primitive.Clear
            aria-label={t("Clear selection")}
            className="absolute inset-y-0 end-0 flex w-10 items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-ring"
          >
            <X aria-hidden className="size-4" />
          </Primitive.Clear>
        )}
      </div>
      <Primitive.Portal container={portalContainer}>
        <Primitive.Positioner sideOffset={4} className="z-[100]" align="start">
          <Primitive.Popup
            dir={dir}
            className="max-h-72 w-[var(--anchor-width)] overflow-y-auto rounded-md border bg-surface p-1 text-sm shadow-lg"
          >
            <div
              role="status"
              aria-live="polite"
              className="text-muted-foreground"
            >
              {status === "loading" && (
                <p className="p-3">{messages?.loading ?? t("Loading operations...")}</p>
              )}
              {status === "error" && (
                <p className="p-3">
                  {messages?.error ?? t("Operations are temporarily unavailable. Try again.")}
                </p>
              )}
              {status === "ready" && items.length === 0 && (
                <p className="p-3">
                  {hint && query.trim().length < hint.minLength ? hint.message : (messages?.empty ?? t("No results"))}
                </p>
              )}
            </div>
            <Primitive.List>
              {(option: ComboboxOption, index: number) => (
                <Fragment key={option.value}>
                  {option.group && option.group !== items[index - 1]?.group && (
                    <div role="presentation" className="px-3 pb-1 pt-2 text-xs font-semibold text-muted-foreground">{option.group}</div>
                  )}
                <Primitive.Item
                  value={option}
                  className="flex cursor-default items-center gap-2 rounded-sm px-3 py-2 text-start outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                >
                  <span className="min-w-0 flex-1">
                    <bdi dir={option.labelDir ?? "auto"} className="block break-words">{option.label}</bdi>
                    {option.detail && (
                      <bdi className="block text-xs text-muted-foreground">
                        {option.detail}
                      </bdi>
                    )}
                  </span>
                  <Primitive.ItemIndicator>
                    <Check aria-hidden className="size-4" />
                  </Primitive.ItemIndicator>
                </Primitive.Item>
                </Fragment>
              )}
            </Primitive.List>
          </Primitive.Popup>
        </Primitive.Positioner>
      </Primitive.Portal>
    </Primitive.Root>
  );
}

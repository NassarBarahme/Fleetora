"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { searchAction } from "@/features/search/search.action";
import { withSessionLock } from "@/lib/auth/session-lock";
import type { SessionUser } from "@/lib/auth/session.types";
import { useLocale } from "@/lib/i18n";

const DESKTOP_ID = "global-search";
const MOBILE_ID = "global-search-mobile";
const MIN_LENGTH = 2;

/** A key pressed while typing (or editing text) must reach that field, never the shortcut. */
function isTyping(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
}

/**
 * OD-220 header search over parcels, merchants and drivers, built on the shared Combobox:
 * typing only searches (server-side, grouped), choosing a row opens the record. `/` and Ctrl+K
 * focus it unless the user is typing in another field. Below 1024px it is an icon that opens a dialog.
 */
export function GlobalSearch({ user }: { user: SessionUser }) {
  const { t } = useLocale();
  const router = useRouter();
  const [dialogOpen, setDialogOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const targets = useRef(new Map<string, string>());
  const companyId = user.orgId;
  const userId = user.id;

  const search = useCallback(async (query: string): Promise<ComboboxOption[]> => {
    const term = query.trim();
    if (!companyId || term.length < MIN_LENGTH) return [];
    const result = await withSessionLock(() => searchAction({ userId, companyId }, term));
    if (result.status !== "ready") throw new Error("Search is unavailable");
    const { parcels, merchants, drivers } = result.groups;
    const options: ComboboxOption[] = [];
    const add = (option: ComboboxOption, href: string) => { targets.current.set(option.value, href); options.push(option); };
    for (const row of parcels ?? []) add({ value: `parcel:${row.id}`, label: row.trackingNumber, labelDir: "ltr", detail: [row.recipientName, row.recipientPhone].filter(Boolean).join(" · "), group: t("Parcels") }, `/app/parcels/${row.id}`);
    for (const row of merchants ?? []) add({ value: `merchant:${row.id}`, label: row.name, detail: row.phone, group: t("Merchants") }, `/app/merchants/${row.id}`);
    // The drivers page has no record URL; its deep-linked ?search= seeds the field with the name.
    for (const row of drivers ?? []) add({ value: `driver:${row.id}`, label: row.name, detail: row.phone, group: t("Drivers") }, `/app/drivers?search=${encodeURIComponent(row.name)}`);
    return options;
  }, [companyId, userId, t]);

  const choose = (option: ComboboxOption | null) => {
    const href = option ? targets.current.get(option.value) : undefined;
    setDialogOpen(false);
    if (href) router.push(href);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || isTyping(event.target)) return;
      const slash = event.key === "/" && !event.ctrlKey && !event.metaKey;
      const palette = (event.key === "k" || event.key === "K") && (event.ctrlKey || event.metaKey);
      if (!slash && !palette) return;
      // A modal dialog owns the keyboard; the search is behind it.
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      if (window.matchMedia("(min-width: 1024px)").matches) document.getElementById(DESKTOP_ID)?.focus();
      else setDialogOpen(true);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (dialogOpen && !dialog.open) {
      dialog.showModal();
      document.getElementById(MOBILE_ID)?.focus();
    }
    if (!dialogOpen && dialog.open) dialog.close();
  }, [dialogOpen]);

  if (!companyId) return null;
  const label = t("Search parcels, merchants and drivers");
  const field = (id: string) => (
    <Combobox
      id={id}
      label={label}
      placeholder={label}
      value={null}
      onChange={choose}
      search={search}
      startIcon={<Search className="size-4" />}
      hint={{ message: t("Type at least two characters to search."), minLength: MIN_LENGTH }}
      messages={{ loading: t("Searching..."), empty: t("No matches"), error: t("Search is temporarily unavailable. Try again.") }}
    />
  );
  return (
    <>
      <div className="hidden min-w-60 flex-1 px-2 lg:block">
        <div className="mx-auto w-full max-w-xl">{field(DESKTOP_ID)}</div>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={t("Open search")}
        aria-haspopup="dialog"
        onClick={() => setDialogOpen(true)}
        className="ms-auto size-10 shrink-0 rounded-md text-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
      >
        <Search aria-hidden="true" className="size-5" />
      </Button>
      <dialog
        ref={dialogRef}
        aria-label={label}
        onClose={() => setDialogOpen(false)}
        onClick={(event) => { if (event.target === event.currentTarget) setDialogOpen(false); }}
        className="fixed inset-x-0 top-0 m-0 w-full max-w-none border-0 border-b border-border bg-surface p-3 text-foreground shadow-lg backdrop:bg-sidebar-navy/55"
      >
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">{dialogOpen && field(MOBILE_ID)}</div>
          <Button type="button" variant="ghost" size="icon" aria-label={t("Close search")} onClick={() => setDialogOpen(false)} className="size-10 shrink-0">
            <X aria-hidden="true" className="size-5" />
          </Button>
        </div>
      </dialog>
    </>
  );
}

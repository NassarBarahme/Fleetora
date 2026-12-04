"use client";
import { useEffect, useId, useRef, useState } from "react";
import { unstable_rethrow } from "next/navigation";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { Label } from "@/components/ui/label";
import { ErrorState } from "@/features/operations/components/operations-ui";
import { searchLocalityOptions } from "@/features/localities/localities.client";
import { withSessionLock } from "@/lib/auth/session-lock";
import { useLocale } from "@/lib/i18n";
import type { CompanyRefusal } from "@/lib/api/company-refusal";
import type { Failure } from "@/features/operations/operations-contract";
import { pricingArabic, pricingEnglish } from "./pricing-copy";
import { pricingAction } from "./pricing.action";
import type { Scope, Zone, ZoneLocality } from "./pricing-contract";

const townName = (locality: ZoneLocality, locale: "ar" | "en") => (locale === "ar" ? locality.nameAr : locality.nameEn);

/** Zone table cell: linked towns in the active language, or a muted "none". */
export function ZoneLocalitySummary({ zone }: { zone: Zone }) {
  const { locale } = useLocale();
  const c = locale === "ar" ? pricingArabic : pricingEnglish;
  const towns = zone.localities ?? [];
  if (!towns.length) return <span className="text-muted-foreground">{c.noLocalities}</span>;
  const shown = towns.slice(0, 3).map(town => townName(town, locale)).join(locale === "ar" ? "، " : ", ");
  return <span>{towns.length > 3 ? `${shown} ${c.moreLocalities.replace("{count}", String(towns.length - 3))}` : shown}</span>;
}

/**
 * OD-105 zone localities: link platform localities (cities/towns) to one company zone.
 * Each change is saved immediately on the server; a town already in another zone is refused.
 */
export function ZoneLocalities({ scope, zone, onClose, onChanged }: { scope: Scope; zone: Zone; onClose: () => void; onChanged: () => void }) {
  const { locale } = useLocale();
  const c = locale === "ar" ? pricingArabic : pricingEnglish;
  const id = useId();
  const [pending, setPending] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [refusal, setRefusal] = useState<CompanyRefusal | null>(null);
  const [search, setSearch] = useState<ComboboxOption | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const towns = zone.localities ?? [];

  async function change(kind: "link-locality" | "unlink-locality", localityId: string) {
    if (pending) return;
    setPending(localityId);
    setFailure(null);
    setRefusal(null);
    try {
      const result = await withSessionLock(() => pricingAction(scope, { kind, id: zone.id, localityId }));
      if (!mounted.current) return;
      if (result.status === "saved") { setSearch(null); onChanged(); }
      else if (result.status === "ready") setFailure("uncertain");
      else { setFailure(result.status); setRefusal(result.refusal ?? null); }
    } catch (error) {
      unstable_rethrow(error);
      if (mounted.current) setFailure("uncertain");
    } finally {
      if (mounted.current) setPending(null);
    }
  }

  return <section aria-labelledby={`${id}-title`} className="space-y-5 rounded-lg border bg-surface p-5 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 id={`${id}-title`} className="font-semibold">{c.localities}: {zone.name}</h3>
      <Button variant="outline" onClick={onClose}>{c.close}</Button>
    </div>
    <p className="text-sm leading-6 text-muted-foreground">{c.localitiesHelp}</p>
    <div className="space-y-2">
      <Label htmlFor={`${id}-add`}>{c.addLocality}</Label>
      <Combobox id={`${id}-add`} label={c.addLocality} placeholder={c.chooseLocality} value={search} disabled={pending !== null}
        search={query => searchLocalityOptions(scope, query, locale)}
        onChange={option => { setSearch(option); if (option) void change("link-locality", option.value); }}
        messages={{ loading: c.searchingLocalities, empty: c.noLocalityMatch, error: c.localitySearchError }} />
    </div>
    {failure && (failure === "conflict" && !refusal
      ? <p role="alert" className="rounded-md border border-danger-border bg-danger-background p-3 text-sm text-danger-foreground">{c.localityTaken}</p>
      : <ErrorState status={failure} refusal={refusal ?? undefined} />)}
    {!towns.length
      ? <p className="text-sm text-muted-foreground">{c.noLocalities}</p>
      : <ul aria-label={c.localities} className="divide-y divide-border rounded-lg border">
        {towns.map(town => <li key={town.id} className="flex min-h-12 items-center justify-between gap-3 ps-4 pe-2 text-sm">
          <span className="font-medium">{townName(town, locale)}</span>
          <Button type="button" variant="ghost" size="icon" className="size-10" disabled={pending !== null}
            aria-label={c.removeLocality.replace("{town}", townName(town, locale))} onClick={() => void change("unlink-locality", town.id)}>
            <X aria-hidden="true" />
          </Button>
        </li>)}
      </ul>}
    <p aria-live="polite" className="sr-only">{pending ? c.saving : ""}</p>
  </section>;
}

"use client";

import dynamic from "next/dynamic";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { Crosshair, MapPin, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { useLocale } from "@/lib/i18n";
import { refusalMessage } from "@/lib/company-refusal-copy";
import { useProtectedSession } from "@/features/auth/session/session-context";
import { localityLabel, type Locality } from "@/features/localities/localities-contract";
import { knownLocality, localityOption as listedOption, searchLocalityOptions, useLocalityMatch, useNearestLocality } from "@/features/localities/localities.client";
import { HEADQUARTERS_TEXT_LIMITS } from "@/features/fleet/fleet-state";
import type { FleetResult, Headquarters, HeadquartersInput } from "@/features/fleet/fleet.types";
import { formatCoordinate, parseCoordinate, roundCoordinate, type CoordinateError } from "./coordinate-input";
import { conflictUnreadableMessage, headquartersMessage } from "./hq-client";
import { HQ_STREET_ZOOM, type Coordinate, type FlyRequest } from "./hq-map";
import { geolocationErrorMessage, LOW_ACCURACY_METERS, useGeolocation } from "./use-geolocation";

const HeadquartersMap = dynamic(() => import("./hq-map"), { ssr: false });

type Locale = "ar" | "en";
const CUSTOM_LOCALITY = "stored";

function localityOption(name: string | null, match: Locality | null | undefined, locale: Locale): ComboboxOption | null {
  if (!name) return null;
  return match ? listedOption(match, locale) : { value: CUSTOM_LOCALITY, label: name };
}
const sameCoordinate = (a: Coordinate | null, b: Coordinate | null) =>
  a === b || (!!a && !!b && roundCoordinate(a.latitude) === roundCoordinate(b.latitude) && roundCoordinate(a.longitude) === roundCoordinate(b.longitude));
const trimmed = (value: string) => value.trim() || null;

/**
 * OD-25 headquarters dialog (OD-105 platform localities): search a listed town, pan the map under a fixed pin or use
 * the device location, then describe the entrance Palestinian-style (town, area/street,
 * landmark). The pin's coordinates are the saved location; names are labels only.
 */
export function HeadquartersDialog({ headquarters: opened, onSave, onSaved, onClose, loadLatest }: {
  headquarters: Headquarters | null;
  onSave: (input: HeadquartersInput) => Promise<FleetResult>;
  /** Fresh read after a 409; undefined when the latest record cannot be read. */
  loadLatest: () => Promise<Headquarters | null | undefined>;
  onSaved: (headquarters: Headquarters) => void;
  onClose: () => void;
}) {
  const { locale, t } = useLocale();
  const c = (en: string, ar: string) => (locale === "ar" ? ar : en);
  const { user } = useProtectedSession();
  const scope = useMemo(() => (user.orgId ? { userId: user.id, companyId: user.orgId } : null), [user.id, user.orgId]);
  const ids = { title: useId(), description: useId(), latitude: useId(), longitude: useId(), locality: useId(), street: useId(), landmark: useId(), search: useId(), location: useId(), error: useId() };
  const dialog = useRef<HTMLDialogElement>(null);
  // The record being edited. It changes only when a 409 loads the latest version into view;
  // its revision is what a save is allowed to replace.
  const [headquarters, setHeadquarters] = useState(opened);
  const initialCoordinate = useMemo<Coordinate | null>(() => headquarters ? { latitude: headquarters.latitude, longitude: headquarters.longitude } : null, [headquarters]);
  const [coordinate, setCoordinate] = useState<Coordinate | null>(initialCoordinate);
  const [fly, setFly] = useState<FlyRequest | null>(null);
  const [search, setSearch] = useState<ComboboxOption | null>(null);
  const [locality, setLocality] = useState<string | null>(headquarters?.locality ?? null);
  const [street, setStreet] = useState(headquarters?.street ?? "");
  const [landmark, setLandmark] = useState(headquarters?.landmark ?? "");
  const [manualOpen, setManualOpen] = useState(false);
  const [manual, setManual] = useState(() => ({ latitude: initialCoordinate ? formatCoordinate(initialCoordinate.latitude) : "", longitude: initialCoordinate ? formatCoordinate(initialCoordinate.longitude) : "" }));
  const [manualErrors, setManualErrors] = useState<{ latitude?: CoordinateError; longitude?: CoordinateError }>({});
  const [locationError, setLocationError] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [conflictLoaded, setConflictLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const flyId = useRef(0);
  // A fine pointer with hover approximates a desktop/laptop, whose location is often Wi-Fi/IP based.
  const [desktop] = useState(() => typeof window !== "undefined" && window.matchMedia("(hover: hover) and (pointer: fine)").matches);

  function moveTo(next: Coordinate, zoom = HQ_STREET_ZOOM) {
    setCoordinate(next);
    setManual({ latitude: formatCoordinate(next.latitude), longitude: formatCoordinate(next.longitude) });
    setManualErrors({});
    setLocationError(false);
    setSaveError(null);
    setFly({ id: ++flyId.current, coordinate: next, zoom });
  }
  function showLatest(latest: Headquarters | null) {
    setHeadquarters(latest);
    setLocality(latest?.locality ?? null);
    setStreet(latest?.street ?? "");
    setLandmark(latest?.landmark ?? "");
    setSearch(null);
    if (latest) moveTo({ latitude: latest.latitude, longitude: latest.longitude });
    else { setCoordinate(null); setManual({ latitude: "", longitude: "" }); setManualErrors({}); }
  }
  const geolocation = useGeolocation(fix => moveTo({ latitude: roundCoordinate(fix.latitude), longitude: roundCoordinate(fix.longitude) }, 17));

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const previous = document.activeElement;
    if (!element.open) element.showModal();
    return () => { if (element.open) element.close(); if (previous instanceof HTMLElement) previous.focus(); };
  }, []);

  const dirty = !sameCoordinate(coordinate, initialCoordinate) || (locality ?? "") !== (headquarters?.locality ?? "") ||
    street.trim() !== (headquarters?.street ?? "") || landmark.trim() !== (headquarters?.landmark ?? "");
  function requestClose() {
    if (busy) return;
    if (dirty) setConfirmDiscard(true);
    else onClose();
  }

  const nearest = useNearestLocality(scope, coordinate);
  const nearbyTown = coordinate && !locality ? nearest.current : null;
  const localityValue = localityOption(locality, useLocalityMatch(scope, locality), locale);
  const searchLocality = async (query: string): Promise<ComboboxOption[]> => (scope ? searchLocalityOptions(scope, query, locale) : []);
  const comboboxMessages = { loading: c("Searching towns…", "جارٍ البحث عن البلدات…"), empty: c("No listed town matches. Move the map under the pin instead.", "لا توجد بلدة مطابقة في القائمة. حرّك الخريطة تحت الدبوس بدلًا من ذلك."), error: c("Town search is unavailable.", "البحث عن البلدات غير متاح.") };

  function chooseSearch(option: ComboboxOption | null) {
    setSearch(option);
    const match = option && scope ? knownLocality(scope, option.value) : null;
    if (!match) return;
    moveTo({ latitude: match.latitude, longitude: match.longitude }, 14);
    if (!locality) setLocality(localityLabel(match, locale));
  }
  function updateManual(axis: "latitude" | "longitude", text: string) {
    const next = { ...manual, [axis]: text };
    setManual(next);
    setManualErrors(errors => ({ ...errors, [axis]: undefined }));
  }
  function applyManual(): Coordinate | null {
    const latitude = parseCoordinate(manual.latitude, "latitude"), longitude = parseCoordinate(manual.longitude, "longitude");
    const errors = { latitude: latitude.ok ? undefined : latitude.error, longitude: longitude.ok ? undefined : longitude.error };
    setManualErrors(errors);
    if (!latitude.ok || !longitude.ok) return null;
    const next = { latitude: latitude.value, longitude: longitude.value };
    if (!sameCoordinate(next, coordinate)) moveTo(next);
    return next;
  }
  const coordinateMessage = (axis: "latitude" | "longitude", error: CoordinateError) => error === "required"
    ? c(axis === "latitude" ? "Enter a latitude." : "Enter a longitude.", axis === "latitude" ? "أدخل خط العرض." : "أدخل خط الطول.")
    : error === "format"
      ? c("Use a decimal number such as 31.903800.", "استخدم رقمًا عشريًا مثل 31.903800.")
      : c(axis === "latitude" ? "Latitude must be between -90 and 90." : "Longitude must be between -180 and 180.", axis === "latitude" ? "يجب أن يكون خط العرض بين ‎-90‎ و‎90‎." : "يجب أن يكون خط الطول بين ‎-180‎ و‎180‎.");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    let point = coordinate;
    if (manualOpen) {
      const typed = applyManual();
      if (!typed) { document.getElementById(parseCoordinate(manual.latitude, "latitude").ok ? ids.longitude : ids.latitude)?.focus(); return; }
      point = typed;
    }
    // Focus the explanation, not the search field: the Combobox opens its list on focus.
    if (!point) { setLocationError(true); requestAnimationFrame(() => document.getElementById(ids.location)?.focus()); return; }
    setBusy(true);
    setSaveError(null);
    setConflictLoaded(false);
    const result = await onSave({
      latitude: roundCoordinate(point.latitude), longitude: roundCoordinate(point.longitude),
      address: headquarters?.address ?? null, locality: trimmed(locality ?? ""), street: trimmed(street), landmark: trimmed(landmark),
      expectedRevision: headquarters?.revision ?? 0,
    });
    if (result.status === "headquarters" && result.data.headquarters) { setBusy(false); onSaved(result.data.headquarters); return; }
    if (result.status === "conflict") {
      // OD-90/OD-98: a company-wide refusal is explained as-is; the record cannot change it.
      if (result.refusal) { setBusy(false); setSaveError(refusalMessage(result.refusal, locale, t)); return; }
      // Saving stays blocked (busy) until the latest record is on screen. Only then is its
      // revision adopted; if it can't be read, the stale revision stays and a retry is refused.
      const latest = await loadLatest();
      setBusy(false);
      if (latest === undefined) { setSaveError(conflictUnreadableMessage(locale)); return; }
      showLatest(latest);
      setConflictLoaded(true);
      return;
    }
    setBusy(false);
    setSaveError(headquartersMessage(result.status, locale));
  }

  const accuracy = geolocation.state.status === "located" ? geolocation.state.fix.accuracy : null;
  return <dialog ref={dialog} aria-labelledby={ids.title} aria-describedby={ids.description} aria-busy={busy}
    onCancel={event => { event.preventDefault(); requestClose(); }}
    onClick={event => { if (event.target === event.currentTarget) requestClose(); }}
    className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-surface p-0 text-foreground backdrop:bg-sidebar-navy/55 sm:m-auto sm:h-auto sm:max-h-[92dvh] sm:w-[calc(100%_-_var(--space-8))] sm:max-w-2xl sm:rounded-xl sm:border sm:shadow-lg">
    <form noValidate onSubmit={submit} className="flex h-full max-h-[inherit] flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] sm:pt-0 sm:pb-0">
      <header className="flex shrink-0 items-start gap-3 border-b border-border px-5 py-4">
        <div className="min-w-0 flex-1">
          <h2 id={ids.title} className="text-lg font-semibold text-brand-navy">{c("Company headquarters", "مقر الشركة")}</h2>
          <p id={ids.description} className="mt-1 text-sm leading-6 text-muted-foreground">{c("Your headquarters centers your maps, measures distances and is where drivers start.", "يُستخدم المقر لتوسيط خرائطك وحساب المسافات، ومنه ينطلق السائقون.")}</p>
        </div>
        <Button type="button" variant="ghost" size="icon" aria-label={c("Close headquarters dialog", "إغلاق نافذة المقر")} disabled={busy} onClick={requestClose} className="size-10 shrink-0"><X aria-hidden="true" /></Button>
      </header>
      <fieldset disabled={busy} className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5">
        <div className="space-y-2">
          <label htmlFor={ids.search} className="text-sm font-medium">{c("Search city or town", "ابحث عن مدينة أو بلدة")}</label>
          <Combobox id={ids.search} label={c("Search city or town", "ابحث عن مدينة أو بلدة")} placeholder={c("e.g. Ramallah, Nablus, Gaza", "مثال: رام الله، نابلس، غزة")} value={search} onChange={chooseSearch} search={searchLocality} messages={comboboxMessages} />
        </div>

        <div className="space-y-2">
          <HeadquartersMap initial={initialCoordinate} interactive flyRequest={fly} label={c("Headquarters map. Drag or use the arrow keys to move the map under the pin.", "خريطة المقر. اسحب أو استخدم مفاتيح الأسهم لتحريك الخريطة تحت الدبوس.")}
            onCenter={next => { if (!sameCoordinate(next, coordinate)) { setCoordinate(next); setManual({ latitude: formatCoordinate(next.latitude), longitude: formatCoordinate(next.longitude) }); setManualErrors({}); setLocationError(false); } }}
            className="h-64 sm:h-72">
            <p data-testid="hq-nearest" className="rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-foreground shadow-sm">
              {!coordinate ? c("Move the map to place the pin", "حرّك الخريطة لوضع الدبوس") : nearest.latest === undefined ? c("Finding the nearest town…", "جارٍ تحديد أقرب بلدة…") : nearest.latest ? c(`Near ${localityLabel(nearest.latest, "en")}`, `بالقرب من ${localityLabel(nearest.latest, "ar")}`) : c("Outside the listed towns", "خارج البلدات المدرجة")}
            </p>
          </HeadquartersMap>
          <p className="text-xs leading-5 text-muted-foreground">{c("The pin stays in the middle. Move the map until it sits on your entrance.", "يبقى الدبوس في المنتصف. حرّك الخريطة حتى يقع على مدخلكم.")}</p>
          {locationError && <p id={ids.location} role="alert" tabIndex={-1} className="rounded-sm text-sm text-destructive outline-none focus-visible:ring-2 focus-visible:ring-ring">{c("Choose a location first: search for your town, use your current location, or move the map under the pin.", "اختر موقعًا أولًا: ابحث عن بلدتك أو استخدم موقعك الحالي أو حرّك الخريطة تحت الدبوس.")}</p>}
        </div>

        <div className="space-y-2">
          <Button type="button" variant="outline" className="min-h-11 w-full sm:w-auto" disabled={geolocation.state.status === "locating"} onClick={geolocation.locate}>
            <Crosshair aria-hidden="true" />{geolocation.state.status === "locating" ? c("Finding your location…", "جارٍ تحديد موقعك…") : c("Use my current location", "استخدم موقعي الحالي")}
          </Button>
          <div aria-live="polite" className="space-y-1 text-xs leading-5">
            {geolocation.state.status === "located" && <p className="text-foreground">{accuracy === null ? c("Location found. Accuracy unknown.", "تم تحديد الموقع. الدقة غير معروفة.") : <>{c("Location found. Accuracy", "تم تحديد الموقع. الدقة")} <bdi dir="ltr">± {Math.round(accuracy).toLocaleString("en")} {c("m", "م")}</bdi></>}</p>}
            {geolocation.state.status === "located" && desktop && (accuracy === null || accuracy > LOW_ACCURACY_METERS) && <p className="text-muted-foreground">{c("Computer locations are often approximate. Move the map so the pin sits on your entrance.", "مواقع أجهزة الكمبيوتر غالبًا تقريبية. حرّك الخريطة حتى يقع الدبوس على مدخلكم.")}</p>}
          </div>
          {geolocation.state.status === "error" && <p role="alert" className="text-sm text-destructive">{geolocationErrorMessage(geolocation.state.error, locale)}</p>}
        </div>

        <fieldset className="space-y-4">
          <legend className="mb-3 text-sm font-semibold text-brand-navy">{c("Address", "العنوان")}</legend>
          <div className="space-y-2">
            <label htmlFor={ids.locality} className="text-sm font-medium">{c("City or town", "المدينة أو البلدة")} <span className="font-normal text-muted-foreground">({t("Optional")})</span></label>
            <Combobox id={ids.locality} label={c("City or town", "المدينة أو البلدة")} placeholder={c("Choose a city or town", "اختر مدينة أو بلدة")} value={localityValue}
              onChange={option => setLocality(!option ? null : option.value === CUSTOM_LOCALITY ? locality : option.label)} search={searchLocality} messages={comboboxMessages} />
            {nearbyTown && <Button type="button" variant="ghost" size="sm" className="h-auto px-0 text-accent-foreground underline-offset-4 hover:bg-transparent hover:underline" onClick={() => setLocality(localityLabel(nearbyTown, locale))}>
              <MapPin aria-hidden="true" />{c(`Use ${localityLabel(nearbyTown, "en")}`, `استخدم ${localityLabel(nearbyTown, "ar")}`)}
            </Button>}
          </div>
          <div className="space-y-2">
            <label htmlFor={ids.street} className="text-sm font-medium">{c("Area or street", "المنطقة أو الشارع")} <span className="font-normal text-muted-foreground">({t("Optional")})</span></label>
            <Input id={ids.street} value={street} maxLength={HEADQUARTERS_TEXT_LIMITS.street} onChange={event => setStreet(event.target.value)} placeholder={c("e.g. Al-Irsal Street, Al-Masyoun", "مثال: شارع الإرسال، الماصيون")} />
          </div>
          <div className="space-y-2">
            <label htmlFor={ids.landmark} className="text-sm font-medium">{c("Nearby landmark", "معلم قريب")} <span className="font-normal text-muted-foreground">({t("Optional")})</span></label>
            <Input id={ids.landmark} value={landmark} maxLength={HEADQUARTERS_TEXT_LIMITS.landmark} onChange={event => setLandmark(event.target.value)} placeholder={c("e.g. Opposite the municipality, next to the mosque", "مثال: مقابل البلدية، بجانب المسجد")} />
          </div>
        </fieldset>

        <details open={manualOpen} onToggle={event => setManualOpen(event.currentTarget.open)} className="rounded-lg border border-border">
          <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring">{c("Enter coordinates manually", "إدخال الإحداثيات يدويًا")}</summary>
          <div className="grid gap-4 border-t border-border p-4 sm:grid-cols-2">
            {(["latitude", "longitude"] as const).map(axis => {
              const error = manualErrors[axis];
              return <div key={axis} className="space-y-2">
                <label htmlFor={ids[axis]} className="text-sm font-medium">{axis === "latitude" ? c("Latitude", "خط العرض") : c("Longitude", "خط الطول")}</label>
                <Input id={ids[axis]} type="text" inputMode="decimal" dir="ltr" autoComplete="off" spellCheck={false} value={manual[axis]}
                  onChange={event => updateManual(axis, event.target.value)} onBlur={() => { if (manual.latitude.trim() && manual.longitude.trim()) applyManual(); }}
                  placeholder={axis === "latitude" ? "31.903800" : "35.203400"} aria-invalid={Boolean(error)} aria-describedby={error ? `${ids[axis]}-error` : undefined} className="text-start" />
                {error && <p id={`${ids[axis]}-error`} className="text-xs text-destructive">{coordinateMessage(axis, error)}</p>}
              </div>;
            })}
            <p className="text-xs leading-5 text-muted-foreground sm:col-span-2">{c("Decimal degrees, rounded to 6 decimal places.", "درجات عشرية، مقرّبة إلى 6 منازل عشرية.")}</p>
          </div>
        </details>
        {conflictLoaded && <p role="alert" className="rounded-md border border-warning-border bg-warning-background p-3 text-sm text-warning">{headquartersMessage("conflict", locale)}</p>}
        {saveError && <p id={ids.error} role="alert" className="rounded-md border border-danger-border bg-danger-background p-3 text-sm text-danger-foreground">{saveError}</p>}
      </fieldset>
      <footer className="flex shrink-0 flex-wrap justify-end gap-3 border-t border-border bg-secondary px-5 py-4">
        <Button type="button" variant="secondary" className="min-h-11" disabled={busy} onClick={requestClose}>{c("Cancel", "إلغاء")}</Button>
        <Button type="submit" variant="primary" className="min-h-11" disabled={busy}>{busy ? c("Saving location…", "جارٍ حفظ الموقع…") : c("Save location", "حفظ الموقع")}</Button>
      </footer>
    </form>
    <ConfirmDialog open={confirmDiscard} title={c("Discard unsaved changes?", "تجاهل التغييرات غير المحفوظة؟")} confirmLabel={c("Discard changes", "تجاهل التغييرات")} cancelLabel={c("Keep editing", "متابعة التعديل")}
      onConfirm={() => { setConfirmDiscard(false); onClose(); }} onClose={() => setConfirmDiscard(false)}>
      {c("The headquarters location and address you changed will not be saved.", "لن يُحفظ موقع المقر والعنوان اللذان غيّرتهما.")}
    </ConfirmDialog>
  </dialog>;
}

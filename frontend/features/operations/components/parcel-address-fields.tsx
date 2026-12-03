"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useId, useMemo, useRef, useState } from "react";
import { Crosshair, MapPin, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useProtectedSession } from "@/features/auth/session/session-context";
import { useCompanyHeadquarters } from "@/features/company-hq/hq-client";
import { formatCoordinate, parseCoordinate, roundCoordinate, type CoordinateError } from "@/features/company-hq/coordinate-input";
import { HQ_STREET_ZOOM, type Coordinate, type FlyRequest } from "@/features/company-hq/hq-map";
import { geolocationErrorMessage, useGeolocation } from "@/features/company-hq/use-geolocation";
import { localityLabel } from "@/features/localities/localities-contract";
import { knownLocality, localityOption, searchLocalityOptions, useLocalityMatch, useNearestLocality } from "@/features/localities/localities.client";
import { useLocale } from "@/lib/i18n";
import { parcelFieldErrorMessages, type ParcelFieldErrors } from "../parcel-validation";

const AddressMap = dynamic(() => import("@/features/company-hq/hq-map"), { ssr: false });
const STORED = "stored";

export type ParcelAddressInitial = {
  locality: string | null;
  area: string;
  landmark: string;
  coordinate: Coordinate | null;
};

const FIELDS = {
  delivery: { locality: "destinationLocality", area: "destinationArea", landmark: "destinationLandmark", mapLabel: "parcelPage.mapLabel", mapHint: "parcelPage.mapHint" },
  // OD-45: the merchant pickup address uses the same parts and picker.
  pickup: { locality: "pickupLocality", area: "pickupArea", landmark: "pickupLandmark", mapLabel: "merchantPage.pickupMapLabel", mapHint: "merchantPage.pickupMapHint" },
} as const;

/**
 * OD-36 destination address: a listed town (OD-105 platform localities), area/street and
 * landmark, plus the exact pin from the shared fixed-centre map picker. Town names are
 * labels; the pin is the location. Coordinates are hidden under "manual coordinates".
 * `variant="pickup"` serves the OD-45 merchant pickup address.
 */
export function ParcelAddressFields({ initial, errors, variant = "delivery", onChange }: { initial: ParcelAddressInitial; errors: ParcelFieldErrors; variant?: keyof typeof FIELDS; onChange?: () => void }) {
  const { t, locale } = useLocale();
  const names = FIELDS[variant];
  const ids = { locality: useId(), area: useId(), landmark: useId(), latitude: useId(), longitude: useId() };
  const [locality, setLocality] = useState<string | null>(initial.locality);
  const [coordinate, setCoordinate] = useState<Coordinate | null>(initial.coordinate);
  const [manual, setManual] = useState(() => ({
    latitude: initial.coordinate ? formatCoordinate(initial.coordinate.latitude) : "",
    longitude: initial.coordinate ? formatCoordinate(initial.coordinate.longitude) : "",
  }));
  const [manualErrors, setManualErrors] = useState<{ latitude?: CoordinateError; longitude?: CoordinateError }>({});
  const [fly, setFly] = useState<FlyRequest | null>(null);
  const flyId = useRef(0);
  const hidden = useRef<HTMLInputElement>(null);
  const { user } = useProtectedSession();
  const scope = useMemo(() => (user.orgId ? { userId: user.id, companyId: user.orgId } : null), [user.id, user.orgId]);
  const headquarters = useCompanyHeadquarters(user).state;
  const hq = headquarters.status === "ready" ? headquarters.headquarters : null;
  // OD-23/OD-38: without a pin, frame the company headquarters when it is known (all staff can read it).
  const [framed, setFramed] = useState(false);
  if (!framed && hq && !initial.coordinate) {
    setFramed(true);
    // A fixed id: user-driven requests count up from 1.
    setFly({ id: -1, coordinate: { latitude: hq.latitude, longitude: hq.longitude }, zoom: 13 });
  }

  // Hidden pin values change without a user input event; tell the form (unsaved-changes guard).
  function notify() {
    onChange?.();
    requestAnimationFrame(() => hidden.current?.dispatchEvent(new Event("change", { bubbles: true })));
  }
  function place(next: Coordinate | null, zoom = HQ_STREET_ZOOM, flyTo = true) {
    setCoordinate(next);
    setManual(next ? { latitude: formatCoordinate(next.latitude), longitude: formatCoordinate(next.longitude) } : { latitude: "", longitude: "" });
    setManualErrors({});
    if (next && flyTo) setFly({ id: ++flyId.current, coordinate: next, zoom });
    notify();
  }
  const geolocation = useGeolocation((fix) => place({ latitude: roundCoordinate(fix.latitude), longitude: roundCoordinate(fix.longitude) }, 17));

  // A stored label shows in the active language once the backend resolves it to a listed town.
  const storedMatch = useLocalityMatch(scope, locality);
  const option = (name: string | null): ComboboxOption | null => {
    if (!name) return null;
    return storedMatch ? localityOption(storedMatch, locale) : { value: STORED, label: name };
  };
  const search = async (query: string): Promise<ComboboxOption[]> => (scope ? searchLocalityOptions(scope, query, locale) : []);
  function chooseLocality(next: ComboboxOption | null) {
    if (!next) { setLocality(null); notify(); return; }
    if (next.value === STORED) return;
    setLocality(next.label);
    const match = scope ? knownLocality(scope, next.value) : null;
    // The town positions the map only; the pin is set by the user.
    if (match && !coordinate) setFly({ id: ++flyId.current, coordinate: { latitude: match.latitude, longitude: match.longitude }, zoom: 14 });
    notify();
  }
  function applyManual() {
    const latitude = parseCoordinate(manual.latitude, "latitude"), longitude = parseCoordinate(manual.longitude, "longitude");
    setManualErrors({ latitude: latitude.ok ? undefined : latitude.error, longitude: longitude.ok ? undefined : longitude.error });
    if (latitude.ok && longitude.ok) place({ latitude: latitude.value, longitude: longitude.value });
  }
  const coordinateMessage = (axis: "latitude" | "longitude") => t(axis === "latitude" ? "Enter a latitude from -90 to 90." : "Enter a longitude from -180 to 180.");
  const nearest = useNearestLocality(scope, coordinate);
  const nearbyTown = coordinate && !locality ? nearest.current : null;
  const accuracy = geolocation.state.status === "located" ? geolocation.state.fix.accuracy : null;
  const error = (name: string) => errors[name];
  const describe = (name: string, id: string) => (error(name) ? { "aria-invalid": true as const, "aria-describedby": `${id}-error` } : {});

  return <div className="space-y-5">
    <div className="space-y-2">
      <Label htmlFor={ids.locality}>{t("parcelPage.locality")}</Label>
      <Combobox id={ids.locality} label={t("parcelPage.locality")} placeholder={t("parcelPage.chooseLocality")} value={option(locality)} onChange={chooseLocality} search={search}
        required
        messages={{ loading: t("parcelPage.searchingTowns"), empty: t("parcelPage.noTown"), error: t("parcelPage.townError") }} />
      <input type="hidden" name={names.locality} value={locality ?? ""} />
      {error(names.locality) === "outsideDeliveryArea"
        ? <p id={`${ids.locality}-error`} role="alert" className="text-sm text-danger-foreground">
          {t("parcelPage.outsideZone")}{" "}
          {/* OD-105: only a Company Admin can link towns to zones (Pricing is admin-only). */}
          {user.role === "COMPANY_ADMIN"
            ? <Link href="/app/pricing" className="font-medium underline underline-offset-4">{t("parcelPage.linkInPricing")}</Link>
            : t("parcelPage.askAdminToLink")}
        </p>
        : error(names.locality) && <p id={`${ids.locality}-error`} role="alert" className="text-sm text-danger-foreground">{t(parcelFieldErrorMessages[error(names.locality)])}</p>}
      {nearbyTown && <Button type="button" variant="ghost" size="sm" className="h-auto px-0 text-accent-foreground underline-offset-4 hover:bg-transparent hover:underline"
        onClick={() => { setLocality(localityLabel(nearbyTown, locale)); notify(); }}>
        <MapPin aria-hidden="true" />{t("parcelPage.near", { place: localityLabel(nearbyTown, locale) })}
      </Button>}
    </div>

    <div className="space-y-2">
      <p className="text-sm font-medium">{t("parcelPage.pin")} <span className="font-normal text-muted-foreground">({t("Optional")})</span></p>
      <AddressMap initial={initial.coordinate} interactive flyRequest={fly} label={t(names.mapLabel)} className="h-56 sm:h-72"
        onCenter={(next) => place(next, HQ_STREET_ZOOM, false)}>
        <p data-testid="parcel-nearest" className="rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-foreground shadow-sm">
          {!coordinate ? t("parcelPage.placePin") : nearest.latest === undefined ? t("parcelPage.findingTown") : nearest.latest ? t("parcelPage.near", { place: localityLabel(nearest.latest, locale) }) : t("parcelPage.outside")}
        </p>
      </AddressMap>
      <p className="text-xs leading-5 text-muted-foreground">{t(names.mapHint)}</p>
      <input ref={hidden} type="hidden" name="latitude" value={coordinate ? String(roundCoordinate(coordinate.latitude)) : ""} />
      <input type="hidden" name="longitude" value={coordinate ? String(roundCoordinate(coordinate.longitude)) : ""} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" className="min-h-11" disabled={geolocation.state.status === "locating"} onClick={geolocation.locate}>
          <Crosshair aria-hidden="true" />{t(geolocation.state.status === "locating" ? "parcelPage.locating" : "parcelPage.useLocation")}
        </Button>
        {coordinate && <Button type="button" variant="ghost" className="min-h-11" onClick={() => place(null)}><X aria-hidden="true" />{t("parcelPage.clearPin")}</Button>}
      </div>
      <div aria-live="polite" className="text-xs leading-5">
        {geolocation.state.status === "located" && <p>{accuracy === null ? t("parcelPage.locatedUnknown") : t("parcelPage.located", { meters: Math.round(accuracy).toLocaleString("en") })}</p>}
      </div>
      {geolocation.state.status === "error" && <p role="alert" className="text-sm text-danger-foreground">{geolocationErrorMessage(geolocation.state.error, locale)}</p>}
      {(error("latitude") || error("longitude")) && <p role="alert" className="text-sm text-danger-foreground">{t(parcelFieldErrorMessages[error("latitude") ?? error("longitude")])}</p>}
    </div>

    <div className="grid gap-5 sm:grid-cols-2">
      <div className="space-y-2">
        <Label htmlFor={ids.area}>{t("parcelPage.area")} <span className="font-normal text-muted-foreground">({t("Optional")})</span></Label>
        <Input id={ids.area} name={names.area} maxLength={200} defaultValue={initial.area} placeholder={t("parcelPage.areaPlaceholder")} {...describe(names.area, ids.area)} />
        {error(names.area) && <p id={`${ids.area}-error`} role="alert" className="text-sm text-danger-foreground">{t(parcelFieldErrorMessages[error(names.area)])}</p>}
      </div>
      <div className="space-y-2">
        <Label htmlFor={ids.landmark}>{t("parcelPage.landmark")} <span className="font-normal text-muted-foreground">({t("Optional")})</span></Label>
        <Input id={ids.landmark} name={names.landmark} maxLength={200} defaultValue={initial.landmark} placeholder={t("parcelPage.landmarkPlaceholder")}
          aria-describedby={[`${ids.landmark}-hint`, error(names.landmark) && `${ids.landmark}-error`].filter(Boolean).join(" ")}
          aria-invalid={error(names.landmark) ? true : undefined} />
        <p id={`${ids.landmark}-hint`} className="text-xs leading-5 text-muted-foreground">{t("parcelPage.landmarkHint")}</p>
        {error(names.landmark) && <p id={`${ids.landmark}-error`} role="alert" className="text-sm text-danger-foreground">{t(parcelFieldErrorMessages[error(names.landmark)])}</p>}
      </div>
    </div>

    <details className="rounded-lg border border-border">
      <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring">{t("parcelPage.manual")}</summary>
      <div className="grid gap-4 border-t border-border p-4 sm:grid-cols-2">
        {(["latitude", "longitude"] as const).map((axis) => <div key={axis} className="space-y-2">
          <Label htmlFor={ids[axis]}>{t(axis === "latitude" ? "parcelPage.latitude" : "parcelPage.longitude")}</Label>
          <Input id={ids[axis]} type="text" inputMode="decimal" dir="ltr" autoComplete="off" spellCheck={false} value={manual[axis]}
            onChange={(event) => { setManual((current) => ({ ...current, [axis]: event.target.value })); setManualErrors((current) => ({ ...current, [axis]: undefined })); }}
            onBlur={() => { if (manual.latitude.trim() && manual.longitude.trim()) applyManual(); }}
            placeholder={axis === "latitude" ? "31.903800" : "35.203400"} aria-invalid={Boolean(manualErrors[axis])} aria-describedby={manualErrors[axis] ? `${ids[axis]}-error` : undefined} className="text-start" />
          {manualErrors[axis] && <p id={`${ids[axis]}-error`} className="text-xs text-danger-foreground">{coordinateMessage(axis)}</p>}
        </div>)}
        <p className="text-xs leading-5 text-muted-foreground sm:col-span-2">{t("parcelPage.manualHint")}</p>
      </div>
    </details>
  </div>;
}

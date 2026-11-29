"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Map as LibreMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/i18n";
import { fleetMapStyle, OPENFREE_ROADMAP_STYLE, PALESTINE_BOUNDS, PALESTINE_CENTER } from "@/features/fleet/map-configuration";
import { localizeRoadmapStyle, settlementMapStyle } from "@/features/fleet/roadmap-style";
import { roundCoordinate } from "./coordinate-input";
import styles from "./hq-map.module.css";

export type Coordinate = { latitude: number; longitude: number };
export type FlyRequest = { id: number; coordinate: Coordinate; zoom: number };

/** Street level: enough to place the pin on an entrance. */
export const HQ_STREET_ZOOM = 16;

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Headquarters map with a fixed centre pin. Interactive: the user pans the map under
 * the pin and every completed move reports the new centre. Static: a non-interactive
 * preview of a saved location.
 */
export default function HeadquartersMap({ initial, interactive, flyRequest, onCenter, label, className, children }: {
  initial: Coordinate | null;
  interactive: boolean;
  flyRequest?: FlyRequest | null;
  onCenter?: (coordinate: Coordinate) => void;
  label: string;
  className?: string;
  children?: ReactNode;
}) {
  const { locale, t } = useLocale();
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<LibreMap | null>(null);
  const onCenterRef = useRef(onCenter);
  // Survives map re-creation (e.g. a language change) so the user's position is kept.
  const centerRef = useRef(initial);
  const lastFly = useRef(0);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(true);
  const [failure, setFailure] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { onCenterRef.current = onCenter; });
  const style = fleetMapStyle(locale);

  useEffect(() => {
    if (!style || !host.current) return;
    let disposed = false;
    let resize: ResizeObserver | undefined;
    void import("maplibre-gl").then(libre => {
      if (disposed || !host.current) return;
      libre.setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href);
      const origin = centerRef.current;
      const instance = new libre.Map({
        container: host.current,
        center: origin ? [origin.longitude, origin.latitude] : PALESTINE_CENTER,
        zoom: origin ? HQ_STREET_ZOOM : 7.7,
        ...(!origin ? { bounds: PALESTINE_BOUNDS, fitBoundsOptions: { padding: 16 } } : {}),
        interactive,
        attributionControl: false,
        maxZoom: 19,
        renderWorldCopies: false,
        locale: { "NavigationControl.ZoomIn": t("Zoom in"), "NavigationControl.ZoomOut": t("Zoom out") },
      });
      map.current = instance;
      instance.addControl(new libre.AttributionControl({ compact: !interactive }), "bottom-left");
      if (interactive) {
        instance.addControl(new libre.NavigationControl({ showCompass: false }), "top-left");
        instance.dragRotate.disable();
        instance.touchZoomRotate.disableRotation();
        instance.keyboard.disableRotation();
      }
      instance.getCanvas().setAttribute("aria-label", label);
      if (!interactive) instance.getCanvas().setAttribute("tabindex", "-1");
      let failed = false;
      instance.on("error", () => { if (!disposed) { failed = true; setFailure(true); setBusy(false); } });
      instance.on("load", () => {
        if (disposed) return;
        setBusy(false);
        setFailure(failed);
        setReady(true);
        // Report only after the user has moved the map: initial framing and resizes
        // (which also emit moveend) are not a location choice.
        let interacted = false;
        instance.on("movestart", event => { if (event.originalEvent) interacted = true; });
        instance.on("moveend", () => {
          if (!interacted) return;
          const center = instance.getCenter();
          const coordinate = { latitude: roundCoordinate(center.lat), longitude: roundCoordinate(center.lng) };
          centerRef.current = coordinate;
          onCenterRef.current?.(coordinate);
        });
      });
      instance.setStyle(style, {
        transformStyle: (_previous, next) => style === OPENFREE_ROADMAP_STYLE ? localizeRoadmapStyle(next, locale) : settlementMapStyle(next),
      });
      resize = new ResizeObserver(() => instance.resize());
      resize.observe(host.current);
    }).catch(() => { if (!disposed) { setFailure(true); setBusy(false); } });
    return () => { disposed = true; resize?.disconnect(); map.current?.remove(); map.current = null; setReady(false); };
  }, [style, interactive, locale, label, t, attempt]);

  useEffect(() => {
    const instance = map.current;
    if (!instance || !ready || !flyRequest || flyRequest.id === lastFly.current) return;
    lastFly.current = flyRequest.id;
    instance.flyTo({ center: [flyRequest.coordinate.longitude, flyRequest.coordinate.latitude], zoom: flyRequest.zoom, duration: reducedMotion() ? 0 : 800, essential: false });
  }, [flyRequest, ready]);

  return <div dir="ltr" className={`${styles.frame} ${className ?? ""}`} data-testid="hq-map">
    <div ref={host} className={styles.canvas} />
    <svg aria-hidden="true" viewBox="0 0 40 40" className={styles.pin}><path d="M20 38s12-12.4 12-21.5C32 9.6 26.6 4 20 4S8 9.6 8 16.5C8 25.6 20 38 20 38Z" strokeWidth="2" /><circle cx="20" cy="16.5" r="4.5" fill="currentColor" /></svg>
    <span aria-hidden="true" className={styles.shadow} />
    {children && <div className={styles.label} dir={locale === "ar" ? "rtl" : "ltr"}>{children}</div>}
    {busy && style && <div className={`${styles.overlay} ${styles.loading}`}><p className="rounded-md border bg-surface px-4 py-2 text-sm text-muted-foreground">{t("Loading map...")}</p></div>}
    {(failure || !style) && <div className={styles.overlay} role="alert" dir={locale === "ar" ? "rtl" : "ltr"}>
      <div className="max-w-xs space-y-3">
        <p className="text-sm font-semibold">{t("Map is unavailable right now")}</p>
        {interactive && <p className="text-xs leading-5 text-muted-foreground">{locale === "ar" ? "يمكنك البحث عن بلدتك أو إدخال الإحداثيات يدويًا." : "You can still search for your town or enter coordinates manually."}</p>}
        {style && <Button variant="outline" size="sm" onClick={() => { setFailure(false); setBusy(true); setAttempt(value => value + 1); }}>{t("Reload map")}</Button>}
      </div>
    </div>}
  </div>;
}

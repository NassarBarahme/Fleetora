"use client";
import { useCallback, useEffect, useRef, useState } from "react";

export type GeolocationFix = { latitude: number; longitude: number; accuracy: number | null };
export type GeolocationError = "insecure" | "unsupported" | "denied" | "unavailable" | "timeout" | "invalid";
export type GeolocationState =
  | { status: "idle" }
  | { status: "locating" }
  | { status: "located"; fix: GeolocationFix }
  | { status: "error"; error: GeolocationError };

/** Above this radius a desktop fix is usually Wi-Fi/IP based and needs manual adjustment. */
export const LOW_ACCURACY_METERS = 100;

export function useGeolocation(onFix: (fix: GeolocationFix) => void) {
  const [state, setState] = useState<GeolocationState>({ status: "idle" });
  const mounted = useRef(true);
  const latest = useRef(onFix);
  useEffect(() => { latest.current = onFix; });
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const locate = useCallback(() => {
    if (!window.isSecureContext) { setState({ status: "error", error: "insecure" }); return; }
    if (!navigator.geolocation) { setState({ status: "error", error: "unsupported" }); return; }
    setState({ status: "locating" });
    try {
      navigator.geolocation.getCurrentPosition(position => {
        if (!mounted.current) return;
        const { latitude, longitude, accuracy } = position.coords;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
          setState({ status: "error", error: "invalid" });
          return;
        }
        const fix = { latitude, longitude, accuracy: Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null };
        setState({ status: "located", fix });
        latest.current(fix);
      }, error => {
        if (!mounted.current) return;
        setState({ status: "error", error: error.code === 1 ? "denied" : error.code === 2 ? "unavailable" : error.code === 3 ? "timeout" : "invalid" });
      }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
    } catch {
      if (mounted.current) setState({ status: "error", error: "insecure" });
    }
  }, []);
  const reset = useCallback(() => setState({ status: "idle" }), []);
  return { state, locate, reset };
}

export function geolocationErrorMessage(error: GeolocationError, locale: "ar" | "en"): string {
  const c = (en: string, ar: string) => (locale === "ar" ? ar : en);
  switch (error) {
    case "insecure": return c("Location access requires a secure connection (HTTPS or localhost).", "يتطلب الوصول إلى الموقع اتصالاً آمناً (HTTPS أو localhost).");
    case "unsupported": return c("This browser can't share your location. Search for your town or move the map under the pin.", "لا يستطيع هذا المتصفح مشاركة موقعك. ابحث عن بلدتك أو حرّك الخريطة تحت الدبوس.");
    case "denied": return c("Allow location access in your browser's site permissions, then try again.", "اسمح بالوصول إلى الموقع من أذونات الموقع في المتصفح، ثم حاول مرة أخرى.");
    case "unavailable": return c("Your current location is unavailable. Check your device settings and try again.", "موقعك الحالي غير متاح. تحقق من إعدادات جهازك وحاول مرة أخرى.");
    case "timeout": return c("The location request timed out. Try again or move the map under the pin.", "انتهت مهلة طلب الموقع. حاول مرة أخرى أو حرّك الخريطة تحت الدبوس.");
    default: return c("The browser couldn't read a valid location. Please try again.", "تعذّر على المتصفح قراءة موقع صالح. حاول مرة أخرى.");
  }
}

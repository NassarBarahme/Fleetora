"use client";
import { useSyncExternalStore } from "react";

/** UI-00: at phone widths (390px) popups open as bottom sheets. */
const narrowQuery = "(max-width: 639px)";
export function useNarrow() {
  return useSyncExternalStore(
    callback => { const media = window.matchMedia(narrowQuery); media.addEventListener("change", callback); return () => media.removeEventListener("change", callback); },
    () => window.matchMedia(narrowQuery).matches,
    () => false,
  );
}

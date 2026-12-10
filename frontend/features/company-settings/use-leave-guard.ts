"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { guardedNavigation } from "./leave-guard";

/**
 * While `active`, closing or reloading the tab uses the browser prompt and a click on an
 * in-app link to another page is held until the user chooses (`pending` is its path).
 * Section links on the same page are never held.
 */
export function useLeaveGuard(active: boolean) {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  const bypass = useRef(false);
  useEffect(() => {
    if (!active) return;
    const beforeUnload = (event: BeforeUnloadEvent) => { if (bypass.current) return; event.preventDefault(); event.returnValue = ""; };
    const click = (event: MouseEvent) => {
      if (bypass.current || event.defaultPrevented || !(event.target instanceof Element)) return;
      const anchor = event.target.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      const path = guardedNavigation({ href: anchor.href, target: anchor.target, download: anchor.hasAttribute("download") }, new URL(window.location.href), event);
      if (path === null) return;
      event.preventDefault();
      event.stopPropagation();
      setPending(path);
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", click, true);
    return () => { window.removeEventListener("beforeunload", beforeUnload); document.removeEventListener("click", click, true); };
  }, [active]);
  const stay = useCallback(() => setPending(null), []);
  const leave = useCallback(() => {
    const path = pending;
    bypass.current = true;
    setPending(null);
    if (path) router.push(path);
  }, [pending, router]);
  return { pending: active ? pending : null, stay, leave };
}

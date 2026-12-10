"use client";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/** Up to two letters from the first two words; Arabic names keep their first letters. */
export function companyInitials(name: string): string {
  const words = name.replace(/^(شركة|مؤسسة)\s+/, "").trim().split(/\s+/).filter(Boolean);
  const letters = words.slice(0, 2).map(word => Array.from(word.replace(/^ال(?=\S{2,})/, ""))[0] ?? "");
  return letters.join("").toLocaleUpperCase() || "?";
}

const sizes = { 32: "size-8 text-xs", 36: "size-9 text-sm", 40: "size-10 text-sm", 48: "size-12 text-base", 72: "size-[4.5rem] text-2xl", 96: "size-24 text-3xl" } as const;
export type CompanyLogoSize = keyof typeof sizes;

type Props = {
  name: string;
  size?: CompanyLogoSize;
  className?: string;
  /** "circle" is the header chip; everywhere else the logo is a rounded tile. */
  shape?: "tile" | "circle";
  /** "contain" (the sidebar frame, OD-220) shows the whole logo on a light, padded background; it is never cropped. */
  fit?: "cover" | "contain";
  /** With the version of the company's logo (from the session), the logo image is shown. */
  companyId?: string;
  version?: number | null;
};

/**
 * UI-00 CompanyLogo (DESIGN_SYSTEM.md): the company logo, or the amber initials avatar when
 * there is none. The initials stay until the image has loaded and return if it cannot be
 * loaded, so a missing file never shows a broken image. Decorative: the name is always shown
 * next to it.
 */
export function CompanyLogo({ companyId, version, ...rest }: Props) {
  // A new version or company is a new picture: its load state starts again.
  return <LogoTile key={`${companyId}:${version}`} src={companyId && version ? `/api/company/logo?c=${encodeURIComponent(companyId)}&v=${version}` : null} {...rest} />;
}

function LogoTile({ name, size = 40, className, shape = "tile", fit = "cover", src }: Omit<Props, "companyId" | "version"> & { src: string | null }) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  const image = useRef<HTMLImageElement>(null);
  // An image that finished loading before hydration never reports it again.
  useEffect(() => {
    const element = image.current;
    if (element?.complete) setState(element.naturalWidth > 0 ? "loaded" : "failed");
  }, [src]);
  return <span data-testid="company-logo" aria-hidden="true"
    className={cn("relative grid shrink-0 place-items-center overflow-hidden bg-primary font-semibold text-primary-foreground", shape === "circle" ? "rounded-full" : "rounded-lg border border-border", sizes[size], className)}>
    <span className={state === "loaded" ? "invisible" : undefined}>{companyInitials(name)}</span>
    {/* eslint-disable-next-line @next/next/no-img-element -- a private, cookie-authenticated image that the Next image optimizer must not fetch */}
    {src && state !== "failed" && <img ref={image} src={src} alt="" draggable={false} decoding="async"
      onLoad={() => setState("loaded")} onError={() => setState("failed")}
      className={cn("absolute inset-0 size-full", fit === "contain" ? "bg-surface object-contain p-1" : "object-cover", state === "loaded" ? "opacity-100" : "opacity-0")} />}
  </span>;
}

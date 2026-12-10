"use client";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/i18n";
import { CROP_MAX_ZOOM, CROP_MIN_ZOOM, cropPosition, cropSourceRect, initialCrop, moveCrop, nudgeCrop, zoomCrop, type Crop, type Natural } from "./logo-crop";
import { LOGO_MAX_BYTES, logoProblemMessage, type LogoProblem } from "./logo-file";

export type PickedLogo = { url: string; natural: Natural };
const OUTPUT_SIDE = 512;
const ZOOM_STEP = 0.25;
const round = (zoom: number) => Math.round(zoom * 100) / 100;

/** The square the user chose, drawn at the size the server stores. WebP where the browser can, then PNG, then JPEG, always under the limit. */
async function renderCrop(source: HTMLImageElement, crop: Crop, natural: Natural, view: number): Promise<Blob> {
  const rect = cropSourceRect(crop, natural, view);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = OUTPUT_SIDE;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No canvas");
  context.imageSmoothingQuality = "high";
  context.drawImage(source, rect.sx, rect.sy, rect.size, rect.size, 0, 0, OUTPUT_SIDE, OUTPUT_SIDE);
  const encode = (type: string, quality?: number) => new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, quality));
  for (const [type, quality] of [["image/webp", 0.92], ["image/png", undefined], ["image/jpeg", 0.92]] as const) {
    const blob = await encode(type, quality);
    if (blob && blob.type === type && blob.size <= LOGO_MAX_BYTES) return blob;
  }
  throw new Error("Could not encode the logo");
}

/**
 * OD-215 crop step: a square view of the chosen picture that can be dragged, moved with the
 * arrow keys and zoomed with the slider, the buttons or + and -, with a live preview at the
 * header and chip sizes. The square it produces is what is uploaded.
 */
export function LogoCropDialog({ picked, onCancel, onSubmit }: { picked: PickedLogo; onCancel: () => void; onSubmit: (image: Blob) => Promise<LogoProblem | null> }) {
  const { locale } = useLocale(), c = (en: string, ar: string) => (locale === "ar" ? ar : en);
  const { natural } = picked;
  const dialog = useRef<HTMLDialogElement>(null), frame = useRef<HTMLDivElement>(null), source = useRef<HTMLImageElement>(null);
  const drag = useRef<{ pointer: number; x: number; y: number } | null>(null);
  const ids = { title: useId(), help: useId() };
  const [view, setView] = useState(280);
  // The crop belongs to the view size it was made at; a different size starts again from the centre.
  const [state, setState] = useState<{ view: number; crop: Crop }>(() => ({ view: 280, crop: initialCrop(natural, 280) }));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<LogoProblem | null>(null);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);
  // The view is as wide as the dialog allows (up to 18rem) and always square.
  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () => { const width = Math.round(element.clientWidth); if (width > 0) setView(width); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const crop = state.view === view ? state.crop : initialCrop(natural, view);
  const setCrop = (change: (current: Crop) => Crop) => setState(previous => ({ view, crop: change(previous.view === view ? previous.crop : initialCrop(natural, view)) }));

  const scale = (view / Math.min(natural.width, natural.height)) * crop.zoom;
  const zoomTo = (zoom: number) => setCrop(current => zoomCrop(current, natural, view, round(zoom)));
  const position = cropPosition(crop, natural, view);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "+" || event.key === "=") zoomTo(crop.zoom + ZOOM_STEP);
    else if (event.key === "-" || event.key === "_") zoomTo(crop.zoom - ZOOM_STEP);
    else if (event.key.startsWith("Arrow")) setCrop(current => nudgeCrop(current, natural, view, event.key, event.shiftKey));
    else return;
    event.preventDefault();
  }
  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY };
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start || start.pointer !== event.pointerId) return;
    drag.current = { ...start, x: event.clientX, y: event.clientY };
    setCrop(current => moveCrop(current, natural, view, event.clientX - start.x, event.clientY - start.y));
  }
  const endDrag = () => { drag.current = null; };

  async function submit() {
    if (!source.current || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const failure = await onSubmit(await renderCrop(source.current, crop, natural, view));
      if (failure) { setProblem(failure); setBusy(false); }
    } catch {
      setProblem("failed");
      setBusy(false);
    }
  }

  const preview = (side: number, circle: boolean) => <div data-testid="logo-preview" aria-hidden="true" style={{ width: side, height: side }}
    className={`relative shrink-0 overflow-hidden border border-border bg-secondary ${circle ? "rounded-full" : "rounded-lg"}`}>
    {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL of the chosen file */}
    <img src={picked.url} alt="" draggable={false} style={{ position: "absolute", left: 0, top: 0, maxWidth: "none", width: natural.width * scale * (side / view), height: natural.height * scale * (side / view), transform: `translate(${crop.x * (side / view)}px, ${crop.y * (side / view)}px)` }} />
  </div>;

  return <dialog ref={dialog} aria-labelledby={ids.title} // Esc is the only user close that does not go through a button. The dialog is also closed by its own
    // cleanup (React runs effects twice in development), so the close event itself must not mean "cancel".
    onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}
    className="fixed inset-0 m-auto max-h-[92dvh] w-[calc(100%_-_var(--space-8))] max-w-md overflow-y-auto rounded-xl border bg-surface p-5 text-foreground shadow-lg backdrop:bg-sidebar-navy/55 sm:p-6">
    <h2 id={ids.title} className="text-lg font-semibold text-brand-navy">{c("Crop your logo", "اقتصاص الشعار")}</h2>
    <p className="mt-1 text-sm leading-6 text-muted-foreground">{c("Move and zoom the picture so the part you want fills the square.", "حرّك الصورة وكبّرها ليملأ الجزء الذي تريده المربع.")}</p>

    <div ref={frame} dir="ltr" className="mx-auto mt-4 aspect-square w-full max-w-[18rem]">
      <div role="group" aria-label={c("Logo crop area", "منطقة اقتصاص الشعار")} aria-describedby={ids.help} tabIndex={0} autoFocus onKeyDown={onKeyDown}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}
        style={{ touchAction: "none" }}
        className="relative size-full cursor-grab select-none overflow-hidden rounded-lg border border-border-strong bg-secondary outline-none active:cursor-grabbing focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
        {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL of the chosen file */}
        <img ref={source} src={picked.url} alt="" draggable={false} style={{ position: "absolute", left: 0, top: 0, maxWidth: "none", width: natural.width * scale, height: natural.height * scale, transform: `translate(${crop.x}px, ${crop.y}px)` }} />
      </div>
    </div>
    <p id={ids.help} className="mt-2 text-center text-xs leading-5 text-muted-foreground">{c("Drag the picture, or use the arrow keys (Shift for bigger steps). Press + or - to zoom.", "اسحب الصورة أو استخدم مفاتيح الأسهم (مع Shift لخطوات أكبر). اضغط + أو - للتكبير.")}</p>
    <p role="status" className="sr-only">{c(`Position: ${position.across}% across, ${position.down}% down, zoom ${crop.zoom}×`, `الموضع: ${position.across}% أفقيًا، ${position.down}% عموديًا، التكبير ${crop.zoom}×`)}</p>

    <div className="mt-4 flex items-center gap-2">
      <Button type="button" variant="ghost" size="icon" aria-label={c("Zoom out", "تصغير")} disabled={busy || crop.zoom <= CROP_MIN_ZOOM} onClick={() => zoomTo(crop.zoom - ZOOM_STEP)}><ZoomOut aria-hidden="true" className="size-5" strokeWidth={1.7} /></Button>
      <input type="range" aria-label={c("Zoom", "التكبير")} min={CROP_MIN_ZOOM} max={CROP_MAX_ZOOM} step={0.05} value={crop.zoom} disabled={busy}
        onChange={event => zoomTo(Number(event.target.value))} className="h-11 min-w-0 flex-1 cursor-pointer accent-primary" />
      <Button type="button" variant="ghost" size="icon" aria-label={c("Zoom in", "تكبير")} disabled={busy || crop.zoom >= CROP_MAX_ZOOM} onClick={() => zoomTo(crop.zoom + ZOOM_STEP)}><ZoomIn aria-hidden="true" className="size-5" strokeWidth={1.7} /></Button>
    </div>

    <div className="mt-3 flex items-center gap-4 rounded-lg bg-secondary/60 p-3">
      <span className="text-sm font-medium text-foreground">{c("Preview", "معاينة")}</span>
      {preview(72, false)}
      {preview(36, true)}
    </div>

    {problem && <p role="alert" className="mt-4 rounded-md border border-warning-border bg-warning-background p-3 text-sm leading-6 text-warning">{logoProblemMessage(problem, locale)}</p>}
    <div className="mt-5 flex flex-wrap justify-end gap-3">
      <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>{c("Cancel", "إلغاء")}</Button>
      <Button type="button" variant="primary" disabled={busy} onClick={() => void submit()}>{busy ? c("Uploading…", "جارٍ الرفع…") : c("Use this logo", "استخدام هذا الشعار")}</Button>
    </div>
  </dialog>;
}

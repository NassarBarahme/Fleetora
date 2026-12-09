"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { Building2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Toast } from "@/components/ui/toast";
import { useLocale } from "@/lib/i18n";
import { headquartersAddressLine } from "./hq-address";
import { useLocalityName } from "@/features/localities/localities.client";
import type { SessionUser } from "@/lib/auth/session.types";
import { formatCoordinate } from "./coordinate-input";
import { onHeadquartersEditorRequest, useCompanyHeadquarters } from "./hq-client";
import { HeadquartersDialog } from "./hq-dialog";

const HeadquartersMap = dynamic(() => import("./hq-map"), { ssr: false });

/** Company settings: small static map of the saved headquarters with an Edit action. */
export function HeadquartersCard({ user }: { user: SessionUser }) {
  const { locale } = useLocale();
  const c = (en: string, ar: string) => (locale === "ar" ? ar : en);
  const { state, save, reload, loadLatest } = useCompanyHeadquarters(user);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const section = useRef<HTMLElement>(null);
  const headquarters = state.status === "ready" ? state.headquarters : null;

  // The header chip's "Headquarters" item: a #headquarters link from another page, or a
  // direct request while this card is mounted. Either opens the editor once loaded.
  const ready = state.status === "ready";
  useEffect(() => {
    if (!ready) return;
    const openFromLink = () => {
      if (window.location.hash !== "#headquarters") return;
      history.replaceState(history.state, "", window.location.pathname + window.location.search);
      section.current?.scrollIntoView({ block: "start" });
      setSaved(false);
      setEditing(true);
    };
    openFromLink();
    return onHeadquartersEditorRequest(() => { section.current?.scrollIntoView({ block: "start" }); setSaved(false); setEditing(true); });
  }, [ready]);

  const town = useLocalityName(user.orgId ? { userId: user.id, companyId: user.orgId } : null, headquarters?.locality, locale);
  const address = headquarters ? headquartersAddressLine(headquarters, locale, town) : "";
  return <section ref={section} id="headquarters" aria-labelledby="headquarters-heading" className="scroll-mt-20 space-y-4 rounded-xl border border-border bg-surface p-5 sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 id="headquarters-heading" className="flex items-center gap-2 text-base font-semibold text-brand-navy"><Building2 aria-hidden="true" className="size-5" strokeWidth={1.7} />{c("Headquarters", "المقر")}</h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{c("Centers your maps, measures distances and is where drivers start.", "يوسّط خرائطك ويحسب المسافات، ومنه ينطلق السائقون.")}</p>
      </div>
      {state.status === "ready" && <Button variant="outline" onClick={() => { setSaved(false); setEditing(true); }} aria-label={headquarters ? c("Edit headquarters", "تعديل المقر") : c("Set headquarters", "تحديد المقر")}>
        {headquarters ? c("Edit", "تعديل") : c("Set headquarters", "تحديد المقر")}
      </Button>}
    </div>
    {state.status === "loading" && <p role="status" className="text-sm text-muted-foreground">{c("Loading headquarters…", "جارٍ تحميل المقر…")}</p>}
    {state.status === "error" && <div role="alert" className="space-y-3 rounded-md border border-danger-border bg-danger-background p-3 text-sm text-danger-foreground">
      <p>{state.reason === "forbidden" ? c("Only company administrators can view headquarters.", "يمكن لمديري الشركة فقط عرض المقر.") : c("Headquarters couldn't be loaded. Try again.", "تعذّر تحميل المقر. حاول مرة أخرى.")}</p>
      {state.reason === "unavailable" && <Button variant="outline" size="sm" onClick={reload}>{c("Try again", "حاول مرة أخرى")}</Button>}
    </div>}
    {state.status === "ready" && !headquarters && <p className="text-sm text-muted-foreground">{c("Headquarters isn't set yet. Until it is, maps open on Palestine.", "لم يُحدَّد المقر بعد. إلى أن يُحدَّد، تفتح الخرائط على فلسطين.")}</p>}
    {headquarters && <div className="space-y-4">
      {/* OD-218: a large preview of the saved point; the editor moves the pin (pan the map under it). */}
      <HeadquartersMap key={headquarters.revision} initial={{ latitude: headquarters.latitude, longitude: headquarters.longitude }} interactive={false} label={c("Headquarters location preview", "معاينة موقع المقر")} className="h-56 sm:h-72" />
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[1fr_auto]">
        <div><dt className="sr-only">{c("Address", "العنوان")}</dt><dd className="font-medium">{address || c("No address details yet", "لا توجد تفاصيل عنوان بعد")}</dd></div>
        <div><dt className="text-xs text-muted-foreground">{c("Coordinates", "الإحداثيات")}</dt><dd><bdi dir="ltr" className="tabular-nums">{formatCoordinate(headquarters.latitude)}, {formatCoordinate(headquarters.longitude)}</bdi></dd></div>
      </dl>
    </div>}
    {saved && <Toast onDismiss={() => setSaved(false)} dismissLabel={c("Dismiss", "إغلاق")}>{c("Headquarters saved.", "تم حفظ المقر.")}</Toast>}
    {editing && state.status === "ready" && <HeadquartersDialog headquarters={headquarters} onSave={save} loadLatest={loadLatest} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); setSaved(true); }} />}
  </section>;
}

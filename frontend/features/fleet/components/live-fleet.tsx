"use client";

import dynamic from "next/dynamic";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/i18n";
import { NoAccess } from "@/components/shared/no-access";
import { useProtectedSession } from "@/features/auth/session/session-context";
import type { SessionUser } from "@/lib/auth/session.types";
import { useFleet } from "../use-fleet";
import { isDriverOnline } from "../fleet-state";
import { liveChip, type ChipTone } from "../fleet-connection";
import { visibleFleetError } from "../fleet-alert";
import { DriverDetails, DriverPanel } from "./driver-panel";
import { HeadquartersDialog } from "@/features/company-hq/hq-dialog";
import { publishHeadquartersSaved, readLatestHeadquarters } from "@/features/company-hq/hq-client";
import { FleetIcon } from "./fleet-icons";
import styles from "./fleet-map.module.css";

const FleetMap = dynamic(() => import("./fleet-map"), { ssr: false });
const chipTone: Record<ChipTone, string> = {
  success: "bg-success", warning: "bg-warning", neutral: "bg-muted-foreground", danger: "bg-destructive",
};

export function LiveFleetPage() {
  const { user } = useProtectedSession();
  if (user.role !== "COMPANY_ADMIN" || !user.company) return <div className="p-4 sm:p-6 lg:p-8"><NoAccess /></div>;
  return <LiveFleet key={`${user.id}:${user.company.id}`} user={user} />;
}

function LiveFleet({ user }: { user: SessionUser }) {
  const { locale, t } = useLocale();
  const fleet = useFleet(user);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [following, setFollowing] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [focusRequest, setFocusRequest] = useState(0);
  const [fitRequest, setFitRequest] = useState(0);
  const [editor, setEditor] = useState(false);
  const [notice, setNotice] = useState("");
  const editButton = useRef<HTMLButtonElement>(null);
  const snapshot = fleet.snapshot;
  const drivers = snapshot?.drivers ?? [];
  const selected = drivers.find(driver => driver.id === selectedId);
  // OD-167: drivers can be online while data arrives, through the stream or
  // through the 15 s snapshot polls when the stream is down.
  const connected = fleet.live;
  const chip = liveChip(fleet.mode, fleet.lastUpdateAt, locale);
  const freshSeconds = snapshot?.freshnessSeconds ?? 60;
  const fleetError = visibleFleetError(fleet.error, snapshot ? drivers.length : null);
  const canFollow = selected && connected && isDriverOnline(selected, fleet.now, freshSeconds);
  if (following && !canFollow) setFollowing(false);
  const activeFollow = following && Boolean(canFollow);
  function editHeadquarters() { setSelectedId(null); setFollowing(false); setEditor(true); setNotice(""); }
  function closeEditor() { setEditor(false); requestAnimationFrame(() => editButton.current?.focus()); }
  function selectDriver(id: string) { setSelectedId(id); setFollowing(false); setFocusRequest(value => value + 1); }
  return <div dir={locale === "ar" ? "rtl" : "ltr"} lang={locale} className="relative isolate h-full min-h-0 w-full overflow-hidden bg-secondary" aria-label={t("Live Tracking")}>
    <div className={`${styles.mapViewport} ${panelOpen && !editor ? styles.withPanel : ""}`}>
      <FleetMap drivers={drivers} headquarters={snapshot?.headquarters ?? null} companyName={user.company?.name ?? ""} now={fleet.now} freshnessSeconds={freshSeconds} connected={connected} selectedId={selectedId} follow={activeFollow} focusRequest={focusRequest} fitRequest={fitRequest} onSelect={selectDriver} onManualMove={() => setFollowing(false)} onEditHeadquarters={snapshot ? editHeadquarters : undefined} />
    </div>
    <div className={`${styles.mapActions} ${panelOpen && !editor ? styles.withPanelActions : ""}`}>
      <div className="flex flex-wrap justify-end gap-2">
      <div className="flex min-h-10 flex-wrap items-center gap-x-2 rounded-lg border bg-surface px-3 shadow-sm" role="status" aria-live="polite" data-testid="fleet-connection"><span className={`size-2 shrink-0 rounded-full ${!snapshot || !drivers.length ? "bg-muted-foreground" : chipTone[chip.tone]}`} /><span className="text-xs font-medium">{!snapshot ? t("Loading drivers...") : !drivers.length ? t("Ready") : chip.label}</span>{snapshot && drivers.length > 0 && chip.updated && <span className="text-xs tabular-nums text-muted-foreground">{chip.updated}</span>}</div>
      <Button variant="outline" onClick={() => { setFollowing(false); setFitRequest(value => value + 1); }} className="min-h-10 bg-surface text-xs shadow-sm"><FleetIcon name="focus" />{t("Show fleet")}</Button>
      {!panelOpen && !editor && <Button className="bg-surface text-foreground shadow-sm" variant="outline" onClick={() => setPanelOpen(true)}><FleetIcon name="drivers" />{t("Drivers")} <span className="tabular-nums">{!snapshot ? "—" : drivers.length.toLocaleString(locale)}</span></Button>}
      {fleet.mode !== "connected" && snapshot && drivers.length > 0 && <Button variant="outline" size="sm" onClick={fleet.retry} className="bg-surface">{t("Reconnect")}</Button>}
      </div>
      {!editor && !selected && <div className={`max-w-xs space-y-2 rounded-lg border bg-surface p-3 shadow-sm ${snapshot && !snapshot.headquarters ? "border-control-border" : ""}`}>
        {snapshot && !snapshot.headquarters && <p className="text-xs leading-5 text-muted-foreground">{locale === "ar" ? "حدّد المقر لتوسيط الخريطة، ودعم التسعير لاحقًا." : "Set headquarters to center your map and support pricing later."}</p>}
        <Button ref={editButton} variant={snapshot && !snapshot.headquarters ? "primary" : "outline"} disabled={!snapshot} onClick={editHeadquarters}><FleetIcon name="building" />{snapshot?.headquarters ? t("Edit company headquarters") : t("Set company headquarters")}</Button>
      </div>}
      {fleetError && (!snapshot || connected) && <div className="max-w-xs rounded-lg border border-danger-border bg-surface p-4 shadow-sm" role="alert"><p className="text-sm text-destructive">{t(fleetError === "unavailable" ? "Fleet tracking is temporarily unavailable. Please try again." : fleetError === "access" ? "Your company access changed. Reload the page to continue." : "Live updates are disconnected. Showing the latest locations.")}</p><Button variant="outline" size="sm" className="mt-3" onClick={fleet.retry}>{t("Retry")}</Button></div>}
    </div>
    {panelOpen && !editor && <DriverPanel drivers={drivers} now={fleet.now} freshnessSeconds={freshSeconds} selectedId={selectedId} loading={fleet.loading} available={Boolean(snapshot)} connected={connected} onSelect={selectDriver} onCollapse={() => setPanelOpen(false)} />}
    {selected && !editor && <DriverDetails driver={selected} now={fleet.now} freshnessSeconds={freshSeconds} connected={connected} following={activeFollow} onFollow={() => { setFollowing(!activeFollow); setFocusRequest(value => value + 1); }} onClose={() => { setSelectedId(null); setFollowing(false); }} />}
    {editor && snapshot && <HeadquartersDialog headquarters={snapshot.headquarters} onSave={fleet.saveHeadquarters} loadLatest={() => readLatestHeadquarters(user)} onClose={closeEditor} onSaved={headquarters => {
      if (user.company) publishHeadquartersSaved(user.company.id, headquarters);
      closeEditor(); setNotice(t("Location saved.")); setFitRequest(value => value + 1);
    }} />}
    {notice && <p role="status" className="absolute bottom-10 left-1/2 z-30 -translate-x-1/2 rounded-lg border border-success-border bg-surface px-5 py-3 text-sm text-success shadow-sm">{notice}</p>}
  </div>;
}

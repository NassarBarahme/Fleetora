"use client";
import Link from "next/link";
import { useState } from "react";
import { Archive, CircleAlert, MapPin, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { SummaryCard } from "@/components/ui/summary-card";
import { useProtectedSession } from "@/features/auth/session/session-context";
import { DriverAccessDenied } from "@/features/drivers/components/driver-feedback";
import { formatDateTime } from "@/lib/date-time";
import { useLocale } from "@/lib/i18n";
import { useWarehouseDetail } from "../use-warehouse-detail";
import type {
  Warehouse,
  WarehouseDetailResult,
  WarehouseReceipt,
  WarehouseScope,
} from "../warehouses.types";
import { WarehouseEditor } from "./warehouse-editor";

const WAREHOUSE_READERS: readonly string[] = ["COMPANY_ADMIN", "OPERATIONS", "WAREHOUSE"];

export function WarehouseDetailView({ id }: { id: string }) {
  const { user } = useProtectedSession();
  // OD-204: operations and warehouse staff read the details; only the administrator edits.
  if (!WAREHOUSE_READERS.includes(user.role) || !user.company || !user.orgId)
    return <DriverAccessDenied />;
  return (
    <Detail
      key={JSON.stringify([user.id, user.orgId, id])}
      id={id}
      scope={{ userId: user.id, companyId: user.orgId }}
      canWrite={user.role === "COMPANY_ADMIN"}
    />
  );
}

function BackLink() {
  const { t } = useLocale();
  return (
    <Button asChild variant="ghost" size="sm" className="mb-4">
      <Link href="/app/warehouses">{t("Back to warehouses")}</Link>
    </Button>
  );
}

function Detail({
  id,
  scope,
  canWrite,
}: {
  id: string;
  scope: WarehouseScope;
  canWrite: boolean;
}) {
  const { t } = useLocale();
  const { result, retry } = useWarehouseDetail(id, scope);
  const [editing, setEditing] = useState(false);
  if (!result)
    return (
      <div className="mx-auto w-full min-w-0 max-w-4xl">
        <BackLink />
        <p role="status" aria-busy="true" className="text-sm text-muted-foreground">
          {t("Loading warehouse...")}
        </p>
      </div>
    );
  if (result.status === "forbidden") return <DriverAccessDenied />;
  if (result.status !== "detail")
    return (
      <div className="mx-auto w-full min-w-0 max-w-4xl">
        <BackLink />
        <DetailError status={result.status} retry={retry} />
      </div>
    );
  const { warehouse, receipts } = result.data;
  return (
    <div className="mx-auto w-full min-w-0 max-w-4xl">
      <BackLink />
      <PageHeader
        title={<bdi>{warehouse.name}</bdi>}
        hint={
          <span className="inline-flex items-start gap-1.5 [overflow-wrap:anywhere]">
            <MapPin aria-hidden="true" className="mt-1 size-3.5 shrink-0" />
            <bdi>{warehouse.address}</bdi>
          </span>
        }
      >
        {warehouse.archived && (
          <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-secondary px-2 py-0.5 text-xs font-medium text-muted-foreground">
            <Archive aria-hidden="true" className="size-3.5" />
            {t("Archived")}
          </span>
        )}
        {canWrite && !warehouse.archived && (
          <Button type="button" variant="outline" onClick={() => setEditing(true)}>
            <Pencil aria-hidden="true" />
            {t("Edit")}
          </Button>
        )}
      </PageHeader>
      <Counts warehouse={warehouse} />
      <Contact warehouse={warehouse} />
      <Receipts receipts={receipts} />
      {canWrite && editing && (
        <WarehouseEditor
          warehouse={warehouse}
          scope={scope}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            retry();
          }}
        />
      )}
    </div>
  );
}

function Counts({ warehouse }: { warehouse: Warehouse }) {
  const { t, locale } = useLocale();
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <SummaryCard
        label={t("Parcels held")}
        value={warehouse.heldParcels.toLocaleString(locale)}
      />
      <SummaryCard
        label={t("Open pickups")}
        value={warehouse.openPickups.toLocaleString(locale)}
      />
    </div>
  );
}

function Contact({ warehouse }: { warehouse: Warehouse }) {
  const { t } = useLocale();
  const missing = t("Not provided");
  const { latitude, longitude } = warehouse;
  return (
    <Card className="mt-6">
      <h3 className="font-semibold text-brand-navy">{t("Contact and hours")}</h3>
      <dl className="mt-3 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        <Row label={t("Contact person")}>
          {warehouse.contactName ? <bdi>{warehouse.contactName}</bdi> : missing}
        </Row>
        <Row label={t("Phone")}>
          {warehouse.phone ? <bdi dir="ltr">{warehouse.phone}</bdi> : missing}
        </Row>
        <Row label={t("Opening hours")}>
          {warehouse.openingHours ? <bdi>{warehouse.openingHours}</bdi> : missing}
        </Row>
        <Row label={t("Map pin (optional)")}>
          {latitude !== null && longitude !== null ? (
            <a
              href={`https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=16/${latitude}/${longitude}`}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              <bdi dir="ltr" className="tabular-nums">{latitude}, {longitude}</bdi>
              {" · "}
              {t("Open in map")}
            </a>
          ) : (
            missing
          )}
        </Row>
        <div className="sm:col-span-2">
          <dt className="text-xs text-muted-foreground">{t("Instructions")}</dt>
          <dd className="mt-1 whitespace-pre-line [overflow-wrap:anywhere]">
            {warehouse.instructions ? <bdi>{warehouse.instructions}</bdi> : missing}
          </dd>
        </div>
      </dl>
    </Card>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function Receipts({ receipts }: { receipts: WarehouseReceipt[] }) {
  const { t, locale } = useLocale();
  return (
    <Card className="mt-6">
      <h3 className="font-semibold text-brand-navy">{t("Recent receipts")}</h3>
      {receipts.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          {t("No parcels have been received here yet.")}
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-border text-sm">
          {receipts.map((receipt, index) => (
            <li
              key={`${receipt.parcelId}-${receipt.receivedAt}-${index}`}
              className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2"
            >
              <div className="min-w-0">
                <Link
                  href={`/app/parcels/${receipt.parcelId}`}
                  className="font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  <bdi dir="ltr">
                    {receipt.trackingNumber ?? t("Parcel without a tracking number")}
                  </bdi>
                </Link>
                <span className="ms-2 text-muted-foreground">
                  {receipt.kind === "RETURNED_TO_WAREHOUSE"
                    ? t("Return received at the warehouse")
                    : t("Received at the warehouse")}
                </span>
              </div>
              <time
                dateTime={receipt.receivedAt}
                className="tabular-nums text-muted-foreground"
              >
                {formatDateTime(receipt.receivedAt, locale)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function DetailError({
  status,
  retry,
}: {
  status: Exclude<WarehouseDetailResult["status"], "detail" | "forbidden">;
  retry: () => void;
}) {
  const { t } = useLocale();
  const message =
    status === "not-found"
      ? t("This warehouse is no longer available.")
      : status === "changed"
        ? t("Your session changed. Reload this page to continue.")
        : t("We couldn’t load this warehouse. Please try again.");
  return (
    <div className="rounded-lg border border-border bg-surface p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <CircleAlert
          aria-hidden="true"
          className="mt-1 size-4 shrink-0 text-danger-foreground"
        />
        <p role="alert" className="text-sm leading-6">
          {message}
        </p>
      </div>
      {(status === "unavailable" || status === "invalid") && (
        <Button type="button" variant="outline" className="mt-4" onClick={retry}>
          {t("Try again")}
        </Button>
      )}
    </div>
  );
}

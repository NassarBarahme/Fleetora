"use client";
import Link from "next/link";
import { useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Package,
  RotateCcw,
  Truck,
  UserRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { STATUS_TONE_FOREGROUNDS } from "@/components/ui/status-map";
import {
  BUSINESS_TIME_ZONE,
  businessToday,
  formatDate,
  formatBusinessDayHeading,
  formatDateTime,
  formatRelativeAge,
} from "@/lib/date-time";
import { formatTrackingNumber } from "@/lib/tracking-number";
import { useLocale, type TranslationKey } from "@/lib/i18n";
import { useProtectedSession } from "@/features/auth/session/session-context";
import type { Data } from "../operations-contract";
import { PARCEL_STATUS_GROUPS, groupCount } from "../parcel-stage-groups";
import { describeHistory } from "../parcel-history";
import { StatusBadge } from "./operations-ui";
import { activityTone, SELECTED_CHIP_CLASS_NAME } from "../today-work";

type DashboardData = Extract<Data, { kind: "dashboard" }>;
type FilterProps = {
  data: DashboardData;
  filters: Record<string, string>;
  search: string;
};
function parcelHref(
  filters: Record<string, string>,
  search: string,
  extra: Record<string, string>,
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({
    ...filters,
    ...(search ? { search } : {}),
    ...extra,
  }))
    if (value) params.set(key, value);
  return `/app/parcels?${params}`;
}
export function Attention({ data, filters, search }: FilterProps) {
  const { t } = useLocale();
  const cards: {
    label: TranslationKey;
    count: number | null;
    href: string;
    action: TranslationKey;
    tone: string;
    icon: typeof Package;
  }[] = [
    {
      label: "Failed delivery awaiting decision",
      count: data.needsAttention.failedDeliveries,
      href: parcelHref(filters, search, { statuses: "FAILED_DELIVERY" }),
      action: "Review parcels",
      tone: "border-danger-border bg-danger-background text-danger-foreground",
      icon: AlertCircle,
    },
    {
      label: "Parcels without driver",
      count: data.needsAttention.unassigned,
      href: parcelHref(filters, search, {
        unassigned: "true",
        statuses: "RECEIVED_FROM_MERCHANT,AT_WAREHOUSE",
      }),
      action: "Review parcels",
      tone: "border-warning-border bg-warning-background text-warning",
      icon: UserRound,
    },
    {
      label: "Pending pickups",
      count: data.needsAttention.pendingPickups,
      href: "/app/pickups",
      action: "Review pickups",
      tone: "border-warning-border bg-warning-background text-warning",
      icon: Truck,
    },
    {
      label: "Pending returns",
      count: data.needsAttention.pendingReturns,
      href: "/app/returns",
      action: "Review returns",
      tone: "border-warning-border bg-warning-background text-warning",
      icon: RotateCcw,
    },
  ];
  return (
    <section aria-label={t("Needs your attention")} className="space-y-3">
      <h3 className="text-base font-semibold">{t("Needs your attention")}</h3>
      {cards.every((card) => !card.count) ? (
        <div className="flex items-start gap-3 rounded-lg border border-success-border bg-success-background p-5 text-success">
          <CheckCircle2 className="size-5 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-medium">{t("All clear")}</p>
            <p className="mt-1 text-sm">
              {t("No parcels need your attention right now.")}
            </p>
          </div>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {cards
            .filter((card) => card.count !== null)
            .map((card) => (
              <Link
                key={card.label}
                href={card.href}
                className={`min-w-0 rounded-lg border p-5 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 ${card.count ? card.tone : "border-border bg-surface text-muted-foreground"}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <span className="text-sm font-medium">{t(card.label)}</span>
                  <card.icon className="size-5 shrink-0" aria-hidden="true" />
                </div>
                <p className="mt-3 text-2xl font-semibold tabular-nums">
                  {card.count}
                </p>
                <p className="mt-3 flex items-center gap-2 text-sm underline">
                  {t(card.action)}
                  <ArrowRight
                    className="size-4 rtl:rotate-180"
                    aria-hidden="true"
                  />
                </p>
              </Link>
            ))}
        </div>
      )}
    </section>
  );
}
export function Pipeline({ data, filters, search }: FilterProps) {
  const { t } = useLocale();
  return (
    <Card aria-label={t("Parcel pipeline")}>
      <h3 className="mb-4 text-base font-semibold">{t("Parcel pipeline")}</h3>
      <nav
        aria-label={t("Parcel pipeline")}
        className="grid grid-cols-2 gap-3 lg:grid-cols-4"
      >
        {PARCEL_STATUS_GROUPS.map((group) => (
          <Link
            key={group.label}
            href={parcelHref(filters, search, {
              statuses: group.statuses.join(","),
            })}
            className="group flex min-h-11 cursor-pointer flex-wrap items-center justify-between gap-3 rounded-md border bg-muted px-4 py-3 text-sm transition-colors hover:border-brand-navy hover:bg-primary-subtle focus-visible:bg-primary-subtle focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 motion-reduce:transition-none"
          >
            <span>{t(group.label)}</span>
            <span className="flex items-center gap-2 text-xl font-semibold tabular-nums">
              {groupCount(group, data.pipeline)}
              <ArrowRight
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground group-hover:text-brand-navy rtl:rotate-180"
              />
            </span>
          </Link>
        ))}
      </nav>
      {data.legacyCount > 0 && (
        <p className="mt-4 text-sm text-muted-foreground">
          {t("Legacy parcels")}: {data.legacyCount}
        </p>
      )}
    </Card>
  );
}
export function Activity({
  data,
  now,
  important,
  onImportant,
}: {
  data: DashboardData;
  now: number;
  important: boolean;
  onImportant: (value: boolean) => void;
}) {
  const { t, locale } = useLocale();
  const { user } = useProtectedSession();
  const [expanded, setExpanded] = useState(false);
  const visible = data.recentActivity.slice(0, expanded ? 20 : 8);
  const groups = new Map<string, typeof visible>();
  for (const event of visible) {
    const day = businessToday(new Date(event.occurredAt ?? ""));
    groups.set(day, [...(groups.get(day) ?? []), event]);
  }
  return (
    <Card aria-label={t("Recent activity")}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-base font-semibold">{t("Recent activity")}</h3>
        <div
          role="group"
          aria-label={t("Activity filter")}
          className="inline-flex gap-1 rounded-lg border bg-muted p-1"
        >
          <Button
            variant="outline"
            aria-pressed={!important}
            className={!important ? SELECTED_CHIP_CLASS_NAME : undefined}
            onClick={() => onImportant(false)}
          >
            {t("All")}
          </Button>
          <Button
            variant="outline"
            aria-pressed={important}
            className={important ? SELECTED_CHIP_CLASS_NAME : undefined}
            onClick={() => onImportant(true)}
          >
            {t("Important")}
          </Button>
        </div>
      </div>
      {!visible.length && (
        <p className="py-4 text-sm text-muted-foreground">
          {t("No recent parcel activity.")}
        </p>
      )}
      {[...groups].map(([day, events]) => (
        <div key={day} className="mt-4">
          <h4 className="mb-2 text-xs font-semibold text-muted-foreground">
            <time dateTime={day} title={formatDate(day, locale)}>
              <bdi>{formatBusinessDayHeading(day, new Date(now), locale)}</bdi>
            </time>
          </h4>
          <ol className="divide-y divide-border">
            {events.map((event) => {
              const line = describeHistory(
                event,
                locale,
                user.company?.currency ?? "ILS",
              );
              const tone = activityTone(event);
              const failureDetails =
                event.toStatus === "FAILED_DELIVERY"
                  ? line.details.join(" · ")
                  : "";
              const inlineReason =
                failureDetails.length <= 80 ? failureDetails : "";
              const sentence = `${line.sentence}${inlineReason ? ` · ${inlineReason}` : ""}`;
              const tracking = event.trackingNumber
                ? formatTrackingNumber(event.trackingNumber)
                : t("Parcel details");
              const Icon =
                event.event === "DRIVER_ASSIGNED" ||
                (event.event === "STATUS_CHANGED" &&
                  event.toStatus === "ASSIGNED")
                  ? UserRound
                  : tone === "danger"
                    ? AlertCircle
                    : event.event === "STATUS_CHANGED" &&
                        event.toStatus?.startsWith("RETURN")
                      ? RotateCcw
                      : tone === "success"
                        ? CheckCircle2
                        : event.event === "STATUS_CHANGED" &&
                            event.toStatus === "OUT_FOR_DELIVERY"
                          ? Truck
                          : Package;
              return (
                <li key={event.id}>
                  <Link
                    href={`/app/parcels/${event.shipmentId}`}
                    className="flex min-w-0 items-start gap-3 rounded-md py-3 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
                  >
                    <Icon
                      aria-hidden="true"
                      data-tone={tone}
                      className={`mt-1 size-4 shrink-0 ${STATUS_TONE_FOREGROUNDS[tone]}`}
                    />
                    <div className="min-w-0 flex-1 space-y-1 text-sm">
                      <div className="flex min-w-0 items-center gap-2 [&>[data-status]]:shrink-0 [&>[data-status]]:whitespace-nowrap">
                        <bdi
                          dir="ltr"
                          title={tracking}
                          className="min-w-0 truncate font-semibold"
                        >
                          {tracking}
                        </bdi>
                        {event.merchantName && (
                          <bdi
                            title={event.merchantName}
                            className="min-w-0 flex-1 truncate text-muted-foreground"
                          >
                            {event.merchantName}
                          </bdi>
                        )}
                        {event.toStatus && (
                          <StatusBadge value={event.toStatus} />
                        )}
                      </div>
                      <div className="flex min-w-0 items-center gap-3">
                        <p
                          title={sentence}
                          className="min-w-0 flex-1 truncate leading-6"
                        >
                          {line.sentence}
                          {inlineReason && (
                            <span className="text-danger-foreground">
                              {" "}
                              · {inlineReason}
                            </span>
                          )}
                        </p>
                        <time
                          dateTime={event.occurredAt ?? undefined}
                          title={formatDateTime(
                            event.occurredAt,
                            locale,
                            BUSINESS_TIME_ZONE,
                          )}
                          className="shrink-0 whitespace-nowrap text-xs text-muted-foreground"
                        >
                          {formatRelativeAge(event.occurredAt, now, locale)}
                        </time>
                      </div>
                      {failureDetails && !inlineReason && (
                        <p className="break-words leading-6 text-danger-foreground">
                          {failureDetails}
                        </p>
                      )}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ol>
        </div>
      ))}
      {data.recentActivity.length > 8 && (
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t pt-4">
          <Button
            variant="outline"
            onClick={() => setExpanded((value) => !value)}
          >
            {t(expanded ? "Show less" : "View all")}
          </Button>
          {expanded && data.recentActivity.length === 20 && (
            <span className="text-xs text-muted-foreground">
              {t("Latest 20 events")}
            </span>
          )}
        </div>
      )}
    </Card>
  );
}

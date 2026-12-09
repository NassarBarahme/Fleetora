"use client";
import Link from "next/link";
import { useLocale, type TranslationKey } from "@/lib/i18n";
import type { BlockingPickups } from "../warehouses.types";

const statusLabel: Record<string, TranslationKey> = {
  REQUESTED: "Pickup requested",
  PROPOSED: "Pickup time proposed",
  CONFIRMED: "Pickup scheduled",
};

// OD-202: the pickups that stop an archive, each leading to the pickups page filtered
// to its stage so the administrator can complete or cancel it.
export function BlockingPickupsList({ blocking }: { blocking: BlockingPickups }) {
  const { t, locale } = useLocale();
  const hidden = blocking.total - blocking.pickups.length;
  return (
    <div className="mt-2 space-y-2">
      <p className="text-sm font-medium">
        {t("Open pickup requests using this warehouse:")}
      </p>
      <ul className="space-y-1 text-sm">
        {blocking.pickups.map((pickup) => (
          <li key={pickup.id} className="flex flex-wrap items-baseline gap-x-2">
            <Link
              href={`/app/pickups?status=${pickup.status}`}
              className="font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              <bdi>{pickup.merchantName || t("A merchant")}</bdi>
            </Link>
            <span className="text-muted-foreground">
              {t(statusLabel[pickup.status] ?? "Pickup requested")}
            </span>
          </li>
        ))}
      </ul>
      {hidden > 0 && (
        <p className="text-sm text-muted-foreground">
          {t("And {count} more.", { count: hidden.toLocaleString(locale) })}
        </p>
      )}
    </div>
  );
}

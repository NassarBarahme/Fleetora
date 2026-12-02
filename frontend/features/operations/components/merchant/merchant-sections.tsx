"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { formatPhoneDisplay } from "@/lib/phone";
import { useLocale, type TranslationKey } from "@/lib/i18n";
import type { Row } from "../../operations-contract";
import { DateTime, DetailsGrid, Money, Panel, StateLabel, valueText } from "../operations-ui";

/** Overview tab: the business profile. Name and status live in the page header. */
export function MerchantProfile({ merchant }: { merchant: Row }) {
  return (
    <Panel title="Business profile">
      <DetailsGrid
        entries={[
          { label: "Contact person", value: valueText(merchant, "contactName") },
          {
            label: "Phone",
            value: <bdi dir="ltr">{formatPhoneDisplay(valueText(merchant, "phone"))}</bdi>,
          },
          {
            label: "Secondary phone",
            value: merchant.secondaryPhone ? (
              <bdi dir="ltr">{formatPhoneDisplay(valueText(merchant, "secondaryPhone"))}</bdi>
            ) : (
              valueText(merchant, "secondaryPhone")
            ),
          },
          { label: "Pickup address", value: valueText(merchant, "pickupAddress") },
          { label: "City / region", value: valueText(merchant, "city") },
          { label: "Internal notes", value: valueText(merchant, "notes") },
          { label: "Recorded at", value: <DateTime value={merchant.createdAt} /> },
        ]}
      />
    </Panel>
  );
}

function WithHint({ value, hint }: { value: ReactNode; hint: TranslationKey }) {
  const { t } = useLocale();
  return (
    <>
      <span className="block">{value}</span>
      <span className="mt-1 block text-xs font-normal leading-5 text-muted-foreground">{t(hint)}</span>
    </>
  );
}

/** Terms tab: amounts as "25 ₪" with the same one-line helpers as the merchant form. */
export function MerchantTerms({ merchant }: { merchant: Row }) {
  const { t } = useLocale();
  return (
    <Panel title="Commercial terms">
      <DetailsGrid
        entries={[
          {
            label: "merchantPage.deliveryFee",
            value: <WithHint value={<Money compact row={merchant} field="deliveryFee" />} hint="merchantPage.deliveryFeeHint" />,
          },
          {
            label: "merchantPage.feePayer",
            value: (
              <WithHint
                value={t(merchant.feePayer === "CUSTOMER" ? "Customer pays" : "Merchant pays")}
                hint="merchantPage.feePayerHint"
              />
            ),
          },
          {
            label: "merchantPage.returnFee",
            value: <WithHint value={<Money compact row={merchant} field="returnFee" />} hint="merchantPage.returnFeeHint" />,
          },
          {
            label: "merchantPage.returnPolicy",
            value: (
              <WithHint
                value={<StateLabel value={valueText(merchant, "returnFeePolicy")} />}
                hint="merchantPage.returnPolicyHint"
              />
            ),
          },
          {
            label: "merchantPage.serviceFee",
            value: <WithHint value={<Money compact row={merchant} field="serviceFee" />} hint="merchantPage.serviceFeeHint" />,
          },
          { label: "Settlement notes", value: valueText(merchant, "paymentNotes") },
        ]}
      />
    </Panel>
  );
}

/** Parcels tab: links into the filtered parcel and return lists. */
export function MerchantParcels({ id, statistics }: { id: string; statistics: Record<string, number> }) {
  const { t } = useLocale();
  const count = (value: number | undefined) => (value ?? 0).toLocaleString("en");
  return (
    <Panel title="Merchant parcel history">
      <div className="flex flex-wrap gap-3">
        <Button asChild variant="outline">
          <Link href={`/app/parcels?merchantId=${id}`}>
            {t("Parcels")} · {count(statistics.total)}
          </Link>
        </Button>
        <Button asChild variant="outline">
          <Link href={`/app/parcels?merchantId=${id}&status=DELIVERED`}>
            {t("Delivered parcels")} · {count(statistics.delivered)}
          </Link>
        </Button>
        <Button asChild variant="outline">
          <Link href={`/app/returns?merchantId=${id}`}>
            {t("Merchant returns")} · {count(statistics.returns)}
          </Link>
        </Button>
      </div>
    </Panel>
  );
}

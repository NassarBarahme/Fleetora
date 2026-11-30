"use client";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { unstable_rethrow } from "next/navigation";
import { EntityCombobox } from "./entity-combobox";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/i18n";
import { readClient } from "@/lib/api/read.client";
import type { Quote } from "@/features/merchant-pricing/pricing-contract";
import type { Scope } from "../operations-contract";
import { displayMoney } from "../money";
import type { Field } from "./operations-ui";

const amountPattern = /^\d{1,14}(?:\.\d{1,3})?$/;
export type QuoteState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; quote: Quote; key: string }
  | { status: "unavailable" };

/**
 * Live quote from the same pricing engine the backend uses on save. It reads
 * merchant, zone and amount from the enclosing form; the quote's version
 * travels with the form so the save is refused if prices changed in between.
 */
export function useParcelQuote(
  scope: Scope,
  anchor: RefObject<HTMLElement | null>,
  onReadyChange: (ready: boolean) => void,
  refresh: number,
) {
  const [state, setState] = useState<QuoteState>({ status: "idle" });
  const [attempt, setAttempt] = useState(0);
  const { userId, companyId } = scope;

  useEffect(() => {
    const form = anchor.current?.closest("form");
    if (!form) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    let generation = 0;
    let quotedKey = "";
    const read = (name: string) => {
      const value = new FormData(form).get(name);
      return typeof value === "string" ? value.trim() : "";
    };
    const update = () => {
      const merchantId = read("merchantId");
      const zoneId = read("zoneId");
      const finalCustomerAmount = read("finalCustomerAmount");
      const key = `${merchantId}|${zoneId}|${finalCustomerAmount}`;
      if (key === quotedKey) return;
      quotedKey = key;
      clearTimeout(timer);
      clearTimeout(timeout);
      controller?.abort();
      const current = ++generation;
      onReadyChange(false);
      if (!merchantId || !zoneId || !amountPattern.test(finalCustomerAmount)) {
        setState({ status: "idle" });
        return;
      }
      setState({ status: "loading" });
      timer = setTimeout(() => {
        controller = new AbortController();
        timeout = setTimeout(() => {
          controller?.abort();
          if (current === generation) {
            generation += 1;
            setState({ status: "unavailable" });
          }
        }, 10000);
        void readClient("operationalPricing", { userId, companyId }, {
            kind: "quote",
            merchantId,
            zoneId,
            finalCustomerAmount,
          }, controller.signal)
          .then((result) => {
            if (current !== generation) return;
            clearTimeout(timeout);
            const ready = result.status === "ready" && result.data.kind === "quote" && Boolean(result.data.quote.pricingVersion);
            onReadyChange(ready);
            setState(
              result.status === "ready" && result.data.kind === "quote" && ready
                ? { status: "ready", quote: result.data.quote, key }
                : { status: "unavailable" },
            );
          })
          .catch((error) => {
            unstable_rethrow(error);
            if (current === generation) {
              clearTimeout(timeout);
              setState({ status: "unavailable" });
            }
          });
      }, 350);
    };
    form.addEventListener("input", update);
    form.addEventListener("change", update);
    // Prefilled pickers resolve their hidden values asynchronously, without a
    // user input event. Re-read the quote inputs when that resolution commits.
    const observer = new MutationObserver(records => {
      if (records.some(record => record.target instanceof HTMLInputElement && ["merchantId", "zoneId", "finalCustomerAmount"].includes(record.target.name))) update();
    });
    observer.observe(form, { subtree: true, attributes: true, attributeFilter: ["value"] });
    update();
    return () => {
      clearTimeout(timer);
      clearTimeout(timeout);
      generation += 1;
      controller?.abort();
      observer.disconnect();
      form.removeEventListener("input", update);
      form.removeEventListener("change", update);
    };
  }, [anchor, userId, companyId, attempt, refresh, onReadyChange]);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  return { state, retry };
}

/** Hidden quote values submitted with the form; empty until a current quote is ready. */
export function QuoteInputs({ state }: { state: QuoteState }) {
  return <>
    <input type="hidden" name="_pricingQuoteKey" value={state.status === "ready" ? state.key : ""} />
    <input type="hidden" name="pricingVersion" value={state.status === "ready" ? state.quote.pricingVersion : ""} />
  </>;
}

/** Idle, loading, unavailable (with retry) and ready quote states. Values come only from the server. */
export function QuoteSummary({ state, retry }: { state: QuoteState; retry: () => void }) {
  const { t, locale } = useLocale();
  const money = (amount: string, currency: string) =>
    displayMoney(amount, currency, locale);
  return <>
    {state.status === "idle" && (
      <p className="text-muted-foreground">
        {t("Choose a merchant, zone and amount to see the price.")}
      </p>
    )}
    {state.status === "loading" && (
      <p role="status" className="text-muted-foreground">
        {t("Calculating price...")}
      </p>
    )}
    {state.status === "unavailable" && (
      <div className="space-y-2">
        <p role="alert" className="text-danger-foreground">
          {t(
            "The price could not be loaded. Retry, or check the merchant's plan and destination zone.",
          )}
        </p>
        <Button type="button" variant="outline" onClick={retry}>{t("Retry")}</Button>
      </div>
    )}
    {state.status === "ready" && (
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2">
        <dt>{t("Delivery fee (merchant pays)")}</dt>
        <dd className="text-end font-medium tabular-nums">
          <bdi>{money(state.quote.deliveryFee, state.quote.currency)}</bdi>
        </dd>
        <dt>{t("Final amount to collect")}</dt>
        <dd className="text-end font-semibold tabular-nums">
          <bdi>{money(state.quote.finalCustomerAmount, state.quote.currency)}</bdi>
        </dd>
        <dt className="text-muted-foreground">{t("Merchant receives")}</dt>
        <dd className="text-end tabular-nums text-muted-foreground">
          <bdi>{money(state.quote.expectedMerchantProceeds, state.quote.currency)}</bdi>
        </dd>
      </dl>
    )}
  </>;
}

/** Destination zone picker plus the live quote, for dialog forms. */
export function PricingQuoteField({
  scope,
  field,
  onReadyChange,
  refresh,
}: {
  scope: Scope;
  field: Field;
  onReadyChange: (ready: boolean) => void;
  refresh: number;
}) {
  const { t } = useLocale();
  const anchor = useRef<HTMLDivElement>(null);
  const { state, retry } = useParcelQuote(scope, anchor, onReadyChange, refresh);
  return (
    <div ref={anchor} className="space-y-3">
      <EntityCombobox scope={scope} kind="zones" name="zoneId" label="Destination zone"
        placeholder="Choose zone" required initialValue={typeof field.value === "string" ? field.value : ""} />
      <QuoteInputs state={state} />
      <section
        aria-label={t("Price quote")}
        aria-live="polite"
        className="rounded-md border bg-surface-secondary p-4 text-sm"
      >
        <QuoteSummary state={state} retry={retry} />
      </section>
    </div>
  );
}

/** Active warehouses of the signed-in company, for receiving a parcel. */
export function WarehouseField({
  scope,
  field,
}: {
  scope: Scope;
  field: Field;
}) {
  return <EntityCombobox scope={scope} kind="warehouses" name={field.name} label={field.label}
    placeholder="Choose warehouse" required={field.required} initialValue={String(field.value ?? "")} />;
}

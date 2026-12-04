"use client";
import { Select } from "@/components/ui/select";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  ErrorState,
  EntityPicker,
  valueNumber,
  valueText,
} from "@/features/operations/components/operations-ui";
import { useOperations } from "@/features/operations/use-operations";
import type { Row } from "@/features/operations/operations-contract";
import { useLocale } from "@/lib/i18n";
import { useCompanyCurrency } from "@/features/auth/session/session-context";
import { pricingArabic, pricingEnglish } from "./pricing-copy";
import { PricingDialog, PricingField, controlStyle } from "./pricing-dialog";
import {
  currency,
  type Plan,
  type PricingData,
  type PricingPage,
  type Scope,
  type Zone,
} from "./pricing-contract";
import { PricingPicker } from "./pricing-picker";
import { usePricing } from "./use-pricing";

export function PricingRead({
  result,
  retry,
  children,
}: {
  result: ReturnType<typeof usePricing>["result"];
  retry: () => void;
  children: (data: PricingData) => ReactNode;
}) {
  const { locale } = useLocale();
  const c = locale === "ar" ? pricingArabic : pricingEnglish;
  if (!result)
    return (
      <p role="status" className="p-5 text-sm text-muted-foreground">
        {c.loading}
      </p>
    );
  if (result.status !== "ready")
    return (
      <ErrorState
        status={result.status === "saved" ? "unavailable" : result.status}
        refusal={result.status === "saved" ? undefined : result.refusal}
        retry={retry}
      />
    );
  return children(result.data);
}
export function PricingPager({
  page,
  onPage,
}: {
  page: PricingPage<unknown>;
  onPage: (value: number) => void;
}) {
  const { locale } = useLocale();
  const c = locale === "ar" ? pricingArabic : pricingEnglish;
  // A single page needs no paging controls.
  if (page.page <= 1 && !page.hasNext) return null;
  return (
    <div className="flex items-center justify-end gap-3">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={page.page <= 1}
        onClick={() => onPage(page.page - 1)}
      >
        {c.previous}
      </Button>
      <span className="text-sm tabular-nums">{page.page}</span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!page.hasNext}
        onClick={() => onPage(page.page + 1)}
      >
        {c.next}
      </Button>
    </div>
  );
}
export function EditPricing({
  scope,
  zone,
  plan,
  kind,
  onClose,
  onSaved,
}: {
  scope: Scope;
  zone?: Zone;
  plan?: Plan;
  kind: "zone" | "plan";
  onClose: () => void;
  onSaved: () => void;
}) {
  const { locale } = useLocale();
  const c = locale === "ar" ? pricingArabic : pricingEnglish;
  const row = zone ?? plan;
  // OD-02: zones and plans always use the single company currency.
  const companyCurrency = useCompanyCurrency() ?? "";
  const title =
    kind === "zone"
      ? row
        ? c.editZone
        : c.newZone
      : row
        ? c.editPlan
        : c.newPlan;
  return (
    <PricingDialog
      title={title}
      scope={scope}
      onClose={onClose}
      onSaved={onSaved}
      confirm={!!row}
      // OD-108: plan edits publish a new version; merchants move only by accepting a proposal.
      note={kind === "plan" ? c.afterApproval : undefined}
      operation={(data) => {
        const selectedCurrency = data.get("currency");
        if (!currency(selectedCurrency)) return null;
        const input = {
          name: String(data.get("name") ?? ""),
          currency: selectedCurrency,
          active: data.get("active") === "on",
          ...(row ? { revision: row.revision } : {}),
        };
        return kind === "zone"
          ? {
              kind: "save-zone",
              id: row?.id,
              input: {
                ...input,
                city: String(data.get("city") ?? ""),
                baseFee: String(data.get("baseFee") ?? ""),
              },
            }
          : { kind: "save-plan", id: row?.id, input };
      }}
    >
      <PricingField name="name" label={c.name} value={row?.name} />
      {kind === "zone" && (
        <>
          <PricingField
            name="city"
            label={c.city}
            value={zone?.city}
            maxLength={100}
          />
          <PricingField
            name="baseFee"
            label={c.baseFee}
            value={zone?.baseFee}
            money
          />
        </>
      )}
      <div className="space-y-2">
        <Label htmlFor="pricing-currency">{c.currency}</Label>
        <Select
          id="pricing-currency"
          name="currency"
          defaultValue={row?.currency ?? companyCurrency}
          className={controlStyle}
          aria-readonly="true"
        >
          <option value={row?.currency ?? companyCurrency}>
            {row?.currency ?? companyCurrency}
          </option>
        </Select>
        {row && (
          <p className="text-xs text-muted-foreground">{c.currencyFixed}</p>
        )}
      </div>
      <label className="flex items-center gap-3 text-sm">
        <input
          name="active"
          type="checkbox"
          defaultChecked={row?.active ?? true}
          className="size-4 accent-brand-navy"
        />
        {c.active}
      </label>
    </PricingDialog>
  );
}
function PlanSelector({
  scope,
  selected,
  onSelect,
  requiredCurrency,
}: {
  scope: Scope;
  selected: Plan | null;
  onSelect: (plan: Plan | null) => void;
  requiredCurrency: string;
}) {
  const { locale } = useLocale();
  const c = locale === "ar" ? pricingArabic : pricingEnglish;
  return <PricingPicker scope={scope} kind="plans" label={c.plan} placeholder={c.choosePlan}
    value={selected} onChange={plan => onSelect(plan?.currency === requiredCurrency ? plan : null)} />;
}

export function AssignPlan({
  scope,
  merchant,
  onSaved,
  onClose,
}: {
  scope: Scope;
  merchant: Row;
  onSaved: () => void;
  onClose: () => void;
}) {
  const { locale } = useLocale();
  const c = locale === "ar" ? pricingArabic : pricingEnglish;
  const [plan, setPlan] = useState<Plan | null>(null);
  return (
    <PricingDialog
      title={`${c.assign}: ${valueText(merchant, "name")}`}
      scope={scope}
      confirm
      // OD-100/OD-104: the backend records a proposal the merchant must accept.
      note={c.proposalHelp}
      submitLabel={c.sendProposal}
      onClose={onClose}
      onSaved={onSaved}
      operation={(data) =>
        plan
          ? {
              kind: "assignment",
              id: merchant.id,
              input: {
                planId: plan.id,
                revision: valueNumber(merchant, "revision"),
                discountAmount: String(data.get("discountAmount") ?? ""),
              },
            }
          : null
      }
    >
      <p className="text-sm leading-6 text-muted-foreground">
        {c.assignmentHelp}
      </p>
      <PlanSelector
        scope={scope}
        selected={plan}
        onSelect={setPlan}
        requiredCurrency={valueText(merchant, "currency")}
      />
      <PricingField
        name="discountAmount"
        label={c.merchantDiscount}
        value="0"
        money
      />
    </PricingDialog>
  );
}
export function MerchantAssignment({
  scope,
  onSaved,
}: {
  scope: Scope;
  onSaved: () => void;
}) {
  const { locale } = useLocale();
  const c = locale === "ar" ? pricingArabic : pricingEnglish;
  const [merchantId, setMerchantId] = useState("");
  return (
    <section className="space-y-5 rounded-lg border bg-surface p-5 sm:p-6">
      <h3 className="font-semibold">{c.assignment}</h3>
      <p className="text-sm text-muted-foreground">{c.assignmentHelp}</p>
      <div>
        <EntityPicker
          scope={scope}
          onChange={setMerchantId}
          field={{
            name: "merchantId",
            label: "Merchant",
            lookup: "merchants",
            required: true,
          }}
        />
      </div>
      {merchantId && (
        <SelectedMerchant
          key={merchantId}
          scope={scope}
          merchantId={merchantId}
          onSaved={onSaved}
        />
      )}
    </section>
  );
}
function SelectedMerchant({
  scope,
  merchantId,
  onSaved,
}: {
  scope: Scope;
  merchantId: string;
  onSaved: () => void;
}) {
  const { locale } = useLocale();
  const c = locale === "ar" ? pricingArabic : pricingEnglish;
  const read = useOperations(scope, { resource: "merchants", id: merchantId });
  const [open, setOpen] = useState(false);
  if (!read.result) return <p role="status">{c.loading}</p>;
  if (read.result.status !== "ready")
    return <ErrorState status={read.result.status} retry={read.retry} />;
  if (read.result.data.kind !== "merchant") return null;
  const merchant = read.result.data.merchant;
  return (
    <div className="space-y-3">
      <p className="text-sm">
        {c.currentMerchant}: <strong>{valueText(merchant, "name")}</strong> ·{" "}
        {valueText(merchant, "currency")}
      </p>
      <Button onClick={() => setOpen(true)}>{c.assign}</Button>
      {open && (
        <AssignPlan
          scope={scope}
          merchant={merchant}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            read.retry();
            onSaved();
          }}
        />
      )}
    </div>
  );
}

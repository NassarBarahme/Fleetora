"use client";
import Link from "next/link";
import { useRouter, useSearchParams, unstable_rethrow } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Breadcrumb } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PageHeader } from "@/components/ui/page-header";
import { StickySummary } from "@/components/ui/sticky-summary";
import { useCompanyCurrency } from "@/features/auth/session/session-context";
import { withSessionLock } from "@/lib/auth/session-lock";
import { useLocale, type TranslationKey } from "@/lib/i18n";
import { formatTrackingNumber } from "@/lib/tracking-number";
import { operationsAction } from "../operations.action";
import type { Result, Row, Scope } from "../operations-contract";
import { parcelFieldErrorMessages, type ParcelFieldErrors } from "../parcel-validation";
import { parcelFormInput } from "../parcel-form-input";
import { currencySymbol } from "../money";
import { useOperations } from "../use-operations";
import { parcelFields } from "./operation-forms";
import { EntityCombobox } from "./entity-combobox";
import { ErrorState, FormField, ReadState, valueNumber, valueText } from "./operations-ui";
import { OperationsWorkspace } from "./operations-workspace";
import { ParcelAddressFields, type ParcelAddressInitial } from "./parcel-address-fields";
import { QuoteInputs, QuoteSummary, useParcelQuote } from "./parcel-pricing-fields";

const LIST = "/app/parcels";
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const SECTIONS: { title: TranslationKey; fields: string[] }[] = [
  { title: "parcelPage.merchant", fields: ["merchantId"] },
  { title: "parcelPage.recipient", fields: ["recipientName", "recipientPhone", "secondaryPhone"] },
  { title: "parcelPage.address", fields: [] },
  { title: "parcelPage.parcel", fields: ["description", "pieces", "weight", "declaredValue", "priority"] },
  { title: "parcelPage.money", fields: ["finalCustomerAmount", "collectionMode"] },
  { title: "parcelPage.schedule", fields: ["scheduledAt"] },
  { title: "parcelPage.reference", fields: ["merchantReference", "notes"] },
];
const ADDRESS_TEXT = ["instructions", "customerNotes"];

/** OD-36 / OD-28: full-page parcel creation (`/app/parcels/new`) and editing (`/app/parcels/[id]/edit`). */
export function ParcelFormPage({ id }: { id?: string }) {
  return (
    <OperationsWorkspace>
      {(scope, permissions) =>
        !permissions.manageParcels ? <ErrorState status="forbidden" />
          : id ? <EditParcel key={`${scope.userId}:${scope.companyId}:${id}`} id={id} scope={scope} />
            : <CreateParcel key={`${scope.userId}:${scope.companyId}`} scope={scope} />}
    </OperationsWorkspace>
  );
}

function CreateParcel({ scope }: { scope: Scope }) {
  const { t } = useLocale();
  // ?merchant=<id> preselects a merchant; the lookup's `selected` read resolves it only for a
  // same-company ACTIVE merchant, otherwise the field stays empty. Malformed ids are not sent.
  const requested = useSearchParams().get("merchant");
  const preselected = requested && UUID.test(requested) ? requested : undefined;
  // "Create and add another" remounts a clean form that keeps the merchant.
  const [round, setRound] = useState<{ count: number; merchantId?: string; createdId?: string }>({ count: 0, merchantId: preselected });
  return <>
    <Breadcrumb label={t("parcelPage.breadcrumb")} items={[{ label: t("parcelPage.parcels"), href: LIST }, { label: t("parcelPage.newParcel") }]} />
    <PageHeader title={t("parcelPage.newParcel")} hint={t("Price is calculated from the merchant's plan and the destination zone.")} />
    {round.createdId && <p role="status" className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-success-border bg-success-subtle p-3 text-sm">
      {t("parcelPage.created")}
      <Link className="font-medium text-brand-navy-hover underline" href={`${LIST}/${round.createdId}`}>{t("parcelPage.viewParcel")}</Link>
    </p>}
    <ParcelForm key={round.count} scope={scope} mode="create" merchantId={round.merchantId}
      onAnother={(createdId, merchantId) => setRound((current) => ({ count: current.count + 1, merchantId, createdId }))} />
  </>;
}

function EditParcel({ id, scope }: { id: string; scope: Scope }) {
  const { t } = useLocale();
  const { result, retry } = useOperations(scope, { resource: "parcels", id });
  return <ReadState result={result} retry={retry}>
    {(data) => {
      if (data.kind !== "parcel") return null;
      const parcel = data.parcel;
      const tracking = formatTrackingNumber(valueText(parcel, "trackingNumber")) || t("Parcel details");
      const editable = parcel.status === "CREATED" && parcel.pricingMode === "FINAL_INCLUSIVE";
      return <>
        <Breadcrumb label={t("parcelPage.breadcrumb")} items={[{ label: t("parcelPage.parcels"), href: LIST }, { label: tracking, href: `${LIST}/${id}`, dir: "ltr" }, { label: t("parcelPage.editParcel") }]} />
        <PageHeader title={t("parcelPage.editParcel")} />
        {editable
          ? <ParcelForm scope={scope} mode="edit" row={parcel} merchantName={data.merchant ? valueText(data.merchant, "name") : undefined} />
          : <p role="alert" className="rounded-md border border-warning-border bg-warning-background p-3 text-sm">{t("parcelPage.notEditable")}</p>}
      </>;
    }}
  </ReadState>;
}

function Section({ title, children }: { title: TranslationKey; children: ReactNode }) {
  const { t } = useLocale();
  return <fieldset className="min-w-0 rounded-lg border bg-surface p-5">
    <legend className="px-1 text-base font-semibold text-brand-navy">{t(title)}</legend>
    <div className="mt-2 grid min-w-0 gap-5 sm:grid-cols-2">{children}</div>
  </fieldset>;
}

function addressInitial(row?: Row | null): ParcelAddressInitial {
  const latitude = row?.latitude, longitude = row?.longitude;
  const structured = typeof row?.destinationLocality === "string";
  return {
    locality: structured ? valueText(row, "destinationLocality") : null,
    // A parcel saved before OD-36 keeps its free text as the area to edit.
    area: structured ? valueText(row, "destinationArea") : valueText(row ?? { id: "" }, "destination"),
    landmark: structured ? valueText(row, "destinationLandmark") : "",
    coordinate: typeof latitude === "number" && typeof longitude === "number" ? { latitude, longitude } : null,
  };
}

function ParcelForm({ scope, mode, row, merchantName, merchantId, onAnother }: {
  scope: Scope;
  mode: "create" | "edit";
  row?: Row | null;
  merchantName?: string;
  merchantId?: string;
  onAnother?: (createdId: string, merchantId: string) => void;
}) {
  const { t } = useLocale();
  const router = useRouter();
  const currency = useCompanyCurrency();
  const anchor = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [fieldErrors, setFieldErrors] = useState<ParcelFieldErrors>({});
  const [quoteReady, setQuoteReady] = useState(false);
  const [quoteRefresh, setQuoteRefresh] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [leaving, setLeaving] = useState<string | null>(null);
  const onQuoteReady = useCallback((ready: boolean) => {
    setQuoteReady(ready);
    if (ready) setFieldErrors((current) => {
      if (!current.pricingVersion) return current;
      const remaining = { ...current };
      delete remaining.pricingVersion;
      return remaining;
    });
  }, []);
  const quote = useParcelQuote(scope, anchor, onQuoteReady, quoteRefresh);
  const fields = new Map(parcelFields(row, merchantName, merchantId).map((field) => [field.name, field]));
  const back = mode === "edit" && row ? `${LIST}/${row.id}` : LIST;

  // Unsaved-changes guard: in-app links ask first; reloads and tab closes get the browser prompt.
  useEffect(() => {
    if (!dirty) return;
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(link instanceof HTMLAnchorElement) || link.target === "_blank" || link.origin !== window.location.origin) return;
      event.preventDefault();
      event.stopPropagation();
      setLeaving(link.pathname + link.search + link.hash);
    };
    const onUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    document.addEventListener("click", onClick, true);
    window.addEventListener("beforeunload", onUnload);
    return () => { document.removeEventListener("click", onClick, true); window.removeEventListener("beforeunload", onUnload); };
  }, [dirty]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const another = submitter instanceof HTMLButtonElement && submitter.value === "another";
    if (busy.current || result?.status === "uncertain") return;
    const data = new FormData(form);
    const text = (name: string) => { const value = data.get(name); return typeof value === "string" ? value : null; };
    const quoteKey = ["merchantId", "zoneId", "finalCustomerAmount"].map((name) => (text(name) ?? "").trim()).join("|");
    if (!quoteReady || !text("pricingVersion") || text("_pricingQuoteKey") !== quoteKey) {
      setFieldErrors({ pricingVersion: "quote" });
      return;
    }
    const { input, errors } = parcelFormInput(text);
    setFieldErrors(errors);
    if (Object.keys(errors).length) {
      form.querySelector<HTMLInputElement>(`[name="${Object.keys(errors)[0]}"]`)?.focus();
      return;
    }
    if (mode === "edit" && row) input.revision = valueNumber(row, "revision");
    busy.current = true;
    setPending(true);
    setResult(null);
    try {
      const next = await withSessionLock(() => operationsAction(scope, { resource: "parcels", action: mode, ...(mode === "edit" && row ? { id: row.id } : {}), input }));
      if (next.status === "ready" && next.data.kind === "saved" && next.data.id) {
        setDirty(false);
        if (another && onAnother) onAnother(next.data.id, String(input.merchantId ?? ""));
        else router.push(`${LIST}/${next.data.id}`);
        return;
      }
      setResult(next);
      setFieldErrors(next.status !== "ready" ? next.fieldErrors ?? {} : {});
      if (next.status !== "ready" && next.fieldErrors?.pricingVersion) {
        setQuoteReady(false);
        setQuoteRefresh((value) => value + 1);
      }
    } catch (error) {
      unstable_rethrow(error);
      setResult({ status: "uncertain" });
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const render = (name: string) => {
    const field = fields.get(name);
    if (!field) return null;
    const money = field.name === "finalCustomerAmount";
    return <div key={name} className={field.span || field.lookup ? "sm:col-span-2" : ""}>
      <FormField field={field} scope={scope} error={fieldErrors[name]} onSelectChange={() => undefined} onQuoteReadyChange={() => undefined} quoteRefresh={0} />
      {money && currency && <p className="mt-1 text-xs text-muted-foreground">{t("parcelPage.amountCurrency", { currency: currencySymbol(currency) })}</p>}
      {field.lookup && fieldErrors[name] && <p role="alert" className="mt-2 text-sm text-danger-foreground">{t(parcelFieldErrorMessages[fieldErrors[name]])}</p>}
    </div>;
  };
  const failed = result && result.status !== "ready" && !Object.keys(fieldErrors).length;

  return <>
    <form noValidate onSubmit={submit} onInput={() => setDirty(true)} onChange={() => setDirty(true)} aria-busy={pending}>
      <div ref={anchor} className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <fieldset disabled={pending || result?.status === "uncertain"} className="min-w-0 space-y-6">
          {SECTIONS.map((section) => <Section key={section.title} title={section.title}>
            {section.title === "parcelPage.address" ? <>
              <div className="sm:col-span-2">
                <EntityCombobox scope={scope} kind="zones" name="zoneId" label="Destination zone" placeholder="Choose zone" required initialValue={typeof fields.get("zoneId")?.value === "string" ? String(fields.get("zoneId")?.value) : ""} />
                {fieldErrors.zoneId && <p role="alert" className="mt-2 text-sm text-danger-foreground">{t(parcelFieldErrorMessages[fieldErrors.zoneId])}</p>}
              </div>
              <div className="sm:col-span-2"><ParcelAddressFields initial={addressInitial(row)} errors={fieldErrors} /></div>
              {ADDRESS_TEXT.map(render)}
            </> : section.fields.map(render)}
          </Section>)}
        </fieldset>
        <StickySummary title={t("parcelPage.priceSummary")} className="text-sm">
          <QuoteInputs state={quote.state} />
          <QuoteSummary state={quote.state} retry={quote.retry} />
          {fieldErrors.pricingVersion && <p role="alert" className="mt-3 text-sm text-danger-foreground">{t(parcelFieldErrorMessages.quote)}</p>}
        </StickySummary>
      </div>
      {failed && <div className="mt-6"><ErrorState status={result.status} planLimit={result.planLimit} readOnly={result.readOnly} message={result.status === "conflict" ? "The price changed. Review the updated quote and save again." : undefined} /></div>}
      <div className="sticky bottom-0 z-10 -mx-4 mt-6 flex flex-wrap items-center justify-end gap-3 border-t bg-surface px-4 py-4 sm:mx-0 sm:rounded-lg sm:border">
        {!quoteReady && <p role="status" className="me-auto text-sm text-muted-foreground">{t("Wait for a current price quote before saving.")}</p>}
        <Button type="button" variant="outline" disabled={pending} onClick={() => (dirty ? setLeaving(back) : router.push(back))}>{t("Cancel")}</Button>
        {mode === "create" && <Button type="submit" value="another" variant="secondary" disabled={pending || result?.status === "uncertain" || !quoteReady}>{t("parcelPage.createAnother")}</Button>}
        <Button type="submit" value="save" variant="primary" disabled={pending || result?.status === "uncertain" || !quoteReady}>
          {t(pending ? "Saving..." : mode === "create" ? "parcelPage.create" : "Save changes")}
        </Button>
      </div>
    </form>
    <ConfirmDialog open={leaving !== null} title={t("parcelPage.discardTitle")} confirmLabel={t("parcelPage.discard")} cancelLabel={t("parcelPage.keepEditing")}
      onConfirm={() => { const target = leaving; setDirty(false); setLeaving(null); if (target) router.push(target); }} onClose={() => setLeaving(null)}>
      {t("parcelPage.discardBody")}
    </ConfirmDialog>
  </>;
}

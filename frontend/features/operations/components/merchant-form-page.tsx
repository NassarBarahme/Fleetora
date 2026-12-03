"use client";
import Link from "next/link";
import { useRouter, unstable_rethrow } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Breadcrumb } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { useCompanyCurrency } from "@/features/auth/session/session-context";
import { merchantInvitationsAction } from "@/features/merchant-access/merchant-invitations.action";
import { InvitationSecret, type IssuedInvitation } from "@/features/merchant-access/company-merchant-invitations";
import { withSessionLock } from "@/lib/auth/session-lock";
import { useLocale, type TranslationKey } from "@/lib/i18n";
import { formatPhoneDisplay } from "@/lib/phone";
import { operationsAction } from "../operations.action";
import type { Result, Row, Scope } from "../operations-contract";
import { currencySymbol, validMoneyInput } from "../money";
import { normalizeParcelPhone, parcelFieldErrorMessages, type ParcelFieldErrors } from "../parcel-validation";
import { useOperations } from "../use-operations";
import { ErrorState, ReadState, valueNumber, valueText } from "./operations-ui";
import { OperationsWorkspace } from "./operations-workspace";
import { ParcelAddressFields, type ParcelAddressInitial } from "./parcel-address-fields";

const LIST = "/app/merchants";
const control = "min-h-10 w-full";

/** UI-00 / OD-45 / OD-28: full-page merchant creation (`/app/merchants/new`) and editing (`/app/merchants/[id]/edit`). */
export function MerchantFormPage({ id }: { id?: string }) {
  return <OperationsWorkspace>
    {(scope, permissions) =>
      !permissions.manageMerchants ? <ErrorState status="forbidden" />
        : id ? <EditMerchant key={`${scope.userId}:${scope.companyId}:${id}`} id={id} scope={scope} />
          : <CreateMerchant key={`${scope.userId}:${scope.companyId}`} scope={scope} />}
  </OperationsWorkspace>;
}

function CreateMerchant({ scope }: { scope: Scope }) {
  const { t } = useLocale();
  return <>
    <Breadcrumb label={t("merchantPage.breadcrumb")} items={[{ label: t("merchantPage.title"), href: LIST }, { label: t("merchantPage.newMerchant") }]} />
    <PageHeader title={t("merchantPage.newMerchant")} />
    <MerchantForm scope={scope} mode="create" />
  </>;
}

function EditMerchant({ id, scope }: { id: string; scope: Scope }) {
  const { t } = useLocale();
  const { result, retry } = useOperations(scope, { resource: "merchants", id });
  return <ReadState result={result} retry={retry}>
    {(data) => data.kind !== "merchant" ? null : <>
      <Breadcrumb label={t("merchantPage.breadcrumb")} items={[{ label: t("merchantPage.title"), href: LIST }, { label: valueText(data.merchant, "name"), href: `${LIST}/${id}` }, { label: t("merchantPage.editMerchant") }]} />
      <PageHeader title={t("merchantPage.editMerchant")} />
      <MerchantForm scope={scope} mode="edit" row={data.merchant} />
    </>}
  </ReadState>;
}

function Section({ title, children }: { title: TranslationKey; children: ReactNode }) {
  const { t } = useLocale();
  return <fieldset className="min-w-0 rounded-lg border bg-surface p-5">
    <legend className="px-1 text-base font-semibold text-brand-navy">{t(title)}</legend>
    <div className="mt-2 grid min-w-0 gap-5 sm:grid-cols-2">{children}</div>
  </fieldset>;
}

/** A labelled control with an optional one-line helper and a localized error, both described. */
function Field({ label, hint, error, span, optional, children }: {
  label: TranslationKey; hint?: string; error?: keyof typeof parcelFieldErrorMessages | "email"; span?: boolean; optional?: boolean;
  children: (props: { id: string; "aria-describedby"?: string; "aria-invalid"?: true }) => ReactNode;
}) {
  const { t } = useLocale();
  const id = useId();
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return <div className={span ? "space-y-2 sm:col-span-2" : "space-y-2"}>
    <Label htmlFor={id}>{t(label)}{optional && <span className="font-normal text-muted-foreground"> ({t("Optional")})</span>}</Label>
    {children({ id, "aria-describedby": described, ...(error ? { "aria-invalid": true as const } : {}) })}
    {hint && <p id={`${id}-hint`} className="text-xs leading-5 text-muted-foreground">{hint}</p>}
    {error && <p id={`${id}-error`} role="alert" className="text-sm text-danger-foreground">{t(error === "email" ? "merchantPage.ownerEmailError" : parcelFieldErrorMessages[error])}</p>}
  </div>;
}

function addressInitial(row?: Row): ParcelAddressInitial {
  const latitude = row?.latitude, longitude = row?.longitude;
  const structured = typeof row?.pickupLocality === "string" && row.pickupLocality !== "";
  return {
    locality: structured ? valueText(row, "pickupLocality") : null,
    // A merchant saved before OD-45 keeps its free pickup text as the area to edit.
    area: structured ? (typeof row?.pickupArea === "string" ? row.pickupArea : "") : (typeof row?.pickupAddress === "string" ? row.pickupAddress : ""),
    landmark: structured && typeof row?.pickupLandmark === "string" ? row.pickupLandmark : "",
    coordinate: typeof latitude === "number" && typeof longitude === "number" ? { latitude, longitude } : null,
  };
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function MerchantForm({ scope, mode, row }: { scope: Scope; mode: "create" | "edit"; row?: Row }) {
  const { t } = useLocale();
  const router = useRouter();
  const currency = useCompanyCurrency() ?? "";
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [errors, setErrors] = useState<ParcelFieldErrors>({});
  const [emailError, setEmailError] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [feePayer, setFeePayer] = useState(typeof row?.feePayer === "string" ? row.feePayer : "MERCHANT");
  const [returnPolicy, setReturnPolicy] = useState(typeof row?.returnFeePolicy === "string" ? row.returnFeePolicy : "ON_MERCHANT_HANDOFF");
  const [created, setCreated] = useState<{ id: string; invitation: IssuedInvitation | "failed" } | null>(null);
  const back = mode === "edit" && row ? `${LIST}/${row.id}` : LIST;
  const text = (name: string) => (typeof row?.[name] === "string" ? String(row[name]) : "");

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
    if (busy.current || result?.status === "uncertain") return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const value = (name: string) => { const item = data.get(name); return typeof item === "string" ? item.trim() : ""; };
    const next: ParcelFieldErrors = {};
    const name = value("name"), contactName = value("contactName");
    if (!name || name.length > 150) next.name = "text150";
    if (!contactName || contactName.length > 150) next.contactName = "text150";
    const phone = normalizeParcelPhone(value("phone"));
    if (!phone) next.phone = "phone";
    const secondary = value("secondaryPhone") ? normalizeParcelPhone(value("secondaryPhone")) : null;
    if (value("secondaryPhone") && !secondary) next.secondaryPhone = "phone";
    if (!value("pickupLocality")) next.pickupLocality = "locality";
    for (const fee of ["deliveryFee", "returnFee", "serviceFee"])
      if (!validMoneyInput(value(fee), currency)) next[fee] = "amount";
    const ownerEmail = value("ownerEmail");
    const badEmail = Boolean(ownerEmail) && !EMAIL.test(ownerEmail);
    setErrors(next);
    setEmailError(badEmail);
    if (Object.keys(next).length || badEmail) {
      const first = Object.keys(next)[0] ?? "ownerEmail";
      form.querySelector<HTMLElement>(first === "pickupLocality" ? "[role=combobox]" : `[name="${first}"]`)?.focus();
      return;
    }
    const latitude = value("latitude"), longitude = value("longitude");
    const input: Record<string, unknown> = {
      name, contactName, phone,
      ...(secondary ? { secondaryPhone: secondary } : {}),
      // OD-45: the server composes the compatible city and pickupAddress from these parts.
      pickupLocality: value("pickupLocality"),
      pickupArea: value("pickupArea") || null,
      pickupLandmark: value("pickupLandmark") || null,
      ...(latitude && longitude ? { latitude: Number(latitude), longitude: Number(longitude) } : {}),
      ...(value("notes") ? { notes: value("notes") } : {}),
      active: mode === "edit" ? data.get("active") === "on" : true,
      currency,
      deliveryFee: value("deliveryFee"),
      feePayer,
      returnFee: value("returnFee"),
      returnFeePolicy: returnPolicy,
      serviceFee: value("serviceFee"),
      ...(value("paymentNotes") ? { paymentNotes: value("paymentNotes") } : {}),
      ...(mode === "edit" && row ? { revision: valueNumber(row, "revision") } : {}),
    };
    busy.current = true;
    setPending(true);
    setResult(null);
    try {
      const saved = await withSessionLock(() => operationsAction(scope, { resource: "merchants", action: mode, ...(mode === "edit" && row ? { id: row.id } : {}), input }));
      if (saved.status === "ready" && saved.data.kind === "saved" && saved.data.id) {
        const id = saved.data.id;
        setDirty(false);
        if (mode === "create" && ownerEmail) {
          const issued = await withSessionLock(() => merchantInvitationsAction(scope, id, { action: "issue", email: ownerEmail })).catch((error: unknown) => { unstable_rethrow(error); return null; });
          setCreated({ id, invitation: issued?.status === "issued" ? issued : "failed" });
          return;
        }
        router.push(`${LIST}/${id}`);
        return;
      }
      setResult(saved);
      setErrors(saved.status !== "ready" ? saved.fieldErrors ?? {} : {});
    } catch (error) {
      unstable_rethrow(error);
      setResult({ status: "uncertain" });
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  if (created)
    return <section className="space-y-4 rounded-lg border bg-surface p-5">
      <p role="status" className="rounded-md border border-success-border bg-success-subtle p-3 text-sm">{t("merchantPage.created")}</p>
      {created.invitation === "failed"
        ? <p role="alert" className="text-sm text-danger-foreground">{t("merchantPage.inviteFailed")}</p>
        : <InvitationSecret issued={created.invitation} onCopied={() => undefined} onDismiss={() => setCreated({ ...created, invitation: "failed" })} />}
      <Button asChild variant="primary"><Link href={`${LIST}/${created.id}`}>{t("merchantPage.openMerchant")}</Link></Button>
    </section>;

  const failed = result && result.status !== "ready" && !Object.keys(errors).length;
  const money = (name: "deliveryFee" | "returnFee" | "serviceFee", label: TranslationKey, hint: TranslationKey) =>
    <Field label={label} hint={`${t(hint)} ${t("merchantPage.amountHint", { currency: currencySymbol(currency) })}`} error={errors[name]}>
      {(props) => <Input {...props} name={name} required inputMode="decimal" dir="ltr" autoComplete="off" maxLength={24} className="text-start"
        defaultValue={text(name) || (mode === "create" ? "0" : "")} />}
    </Field>;

  return <>
    <form noValidate data-validation="custom" onSubmit={submit} onInput={() => setDirty(true)} onChange={() => setDirty(true)} aria-busy={pending}>
      <fieldset disabled={pending || result?.status === "uncertain"} className="min-w-0 space-y-6">
        <Section title="merchantPage.section.business">
          <Field label="merchantPage.name" error={errors.name} span>
            {(props) => <Input {...props} name="name" required maxLength={150} defaultValue={text("name")} />}
          </Field>
          <Field label="merchantPage.notes" hint={t("merchantPage.notesHint")} error={errors.notes} span optional>
            {(props) => <textarea {...props} name="notes" maxLength={2000} rows={3} defaultValue={text("notes")}
              className="w-full rounded-md border border-[var(--control-border)] bg-surface px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-ring" />}
          </Field>
          {mode === "edit" && <div className="space-y-1 sm:col-span-2">
            <label className="flex min-h-10 items-center gap-3 text-sm font-medium">
              <input type="checkbox" name="active" defaultChecked={row?.active !== false} aria-describedby="merchant-active-hint" className="size-5 accent-[var(--primary)]" />
              {t("merchantPage.active")}
            </label>
            <p id="merchant-active-hint" className="text-xs leading-5 text-muted-foreground">{t("merchantPage.activeHint")}</p>
          </div>}
        </Section>
        <Section title="merchantPage.section.contact">
          <Field label="merchantPage.contactName" error={errors.contactName} span>
            {(props) => <Input {...props} name="contactName" required maxLength={150} defaultValue={text("contactName")} />}
          </Field>
          <Field label="merchantPage.phone" hint={t("merchantPage.phoneHint")} error={errors.phone}>
            {(props) => <Input {...props} name="phone" type="tel" required dir="ltr" autoComplete="tel" maxLength={40} className="text-start"
              defaultValue={row?.phone ? formatPhoneDisplay(text("phone")) : ""} />}
          </Field>
          <Field label="merchantPage.secondaryPhone" error={errors.secondaryPhone} optional>
            {(props) => <Input {...props} name="secondaryPhone" type="tel" dir="ltr" maxLength={40} className="text-start"
              defaultValue={row?.secondaryPhone ? formatPhoneDisplay(text("secondaryPhone")) : ""} />}
          </Field>
        </Section>
        <Section title="merchantPage.section.pickup">
          <div className="sm:col-span-2"><ParcelAddressFields variant="pickup" initial={addressInitial(row)} errors={errors} onChange={() => setDirty(true)} /></div>
        </Section>
        <Section title="merchantPage.section.fees">
          <Field label="merchantPage.currency" hint={t("merchantPage.currencyHint")} span>
            {(props) => <Input {...props} name="currencyDisplay" readOnly dir="ltr" className="text-start" value={`${currencySymbol(currency)} ${currency}`} />}
          </Field>
          {money("deliveryFee", "merchantPage.deliveryFee", "merchantPage.deliveryFeeHint")}
          <Field label="merchantPage.feePayer" hint={t("merchantPage.feePayerHint")} error={errors.feePayer}>
            {(props) => <Select {...props} value={feePayer} onChange={(event) => { setFeePayer(event.target.value); setDirty(true); }} className={control}>
              <option value="MERCHANT">{t("merchantPage.merchantPays")}</option>
              <option value="CUSTOMER">{t("merchantPage.customerPays")}</option>
            </Select>}
          </Field>
          {money("returnFee", "merchantPage.returnFee", "merchantPage.returnFeeHint")}
          <Field label="merchantPage.returnPolicy" hint={t("merchantPage.returnPolicyHint")} error={errors.returnFeePolicy}>
            {(props) => <Select {...props} value={returnPolicy} onChange={(event) => { setReturnPolicy(event.target.value); setDirty(true); }} className={control}>
              <option value="ON_MERCHANT_HANDOFF">{t("merchantPage.returnOnHandoff")}</option>
              <option value="NONE">{t("merchantPage.returnNone")}</option>
            </Select>}
          </Field>
          {money("serviceFee", "merchantPage.serviceFee", "merchantPage.serviceFeeHint")}
          <Field label="merchantPage.paymentNotes" hint={t("merchantPage.paymentNotesHint")} span optional>
            {(props) => <textarea {...props} name="paymentNotes" maxLength={1000} rows={2} defaultValue={text("paymentNotes")}
              className="w-full rounded-md border border-[var(--control-border)] bg-surface px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-ring" />}
          </Field>
        </Section>
        <Section title="merchantPage.section.owner">
          {mode === "create"
            ? <Field label="merchantPage.ownerEmail" hint={t("merchantPage.ownerIntro")} error={emailError ? "email" : undefined} span>
                {(props) => <Input {...props} name="ownerEmail" type="email" dir="ltr" autoComplete="email" maxLength={254} className="text-start" />}
              </Field>
            : <p className="text-sm text-muted-foreground sm:col-span-2">
                {t("merchantPage.ownerEdit")}{" "}
                <Link href={`${LIST}/${row?.id}?tab=access`} className="font-medium text-brand-navy-hover underline underline-offset-4">{t("merchantPage.ownerManage")}</Link>
              </p>}
        </Section>
      </fieldset>
      {failed && <div className="mt-6"><ErrorState status={result.status} planLimit={result.planLimit} readOnly={result.readOnly} /></div>}
      <div className="sticky bottom-0 z-10 -mx-4 mt-6 flex flex-wrap items-center justify-end gap-3 border-t bg-surface px-4 py-4 sm:mx-0 sm:rounded-lg sm:border">
        <Button type="button" variant="outline" disabled={pending} onClick={() => (dirty ? setLeaving(back) : router.push(back))}>{t("Cancel")}</Button>
        <Button type="submit" variant="primary" disabled={pending || result?.status === "uncertain"}>
          {t(pending ? "Saving..." : mode === "create" ? "merchantPage.saveCreate" : "Save changes")}
        </Button>
      </div>
    </form>
    <ConfirmDialog open={leaving !== null} title={t("parcelPage.discardTitle")} confirmLabel={t("parcelPage.discard")} cancelLabel={t("parcelPage.keepEditing")}
      onConfirm={() => { const target = leaving; setDirty(false); setLeaving(null); if (target) router.push(target); }} onClose={() => setLeaving(null)}>
      {t("merchantPage.discardBody")}
    </ConfirmDialog>
  </>;
}

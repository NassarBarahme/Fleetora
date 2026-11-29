"use client";
import { EmptyState } from "@/components/ui/empty-state";
import { Card } from "@/components/ui/card";
import { Table } from "@/components/ui/table";
import { ErrorState as SharedErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import { Select } from "@/components/ui/select";
import { StatusBadge as SharedStatusBadge } from "@/components/ui/status-badge";
import { formatDateTime } from "@/lib/date-time";
import { LocalizedDateInput } from "@/components/ui/localized-date-input";
import { NoAccess } from "@/components/shared/no-access";
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { unstable_rethrow } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale, type TranslationKey } from "@/lib/i18n";
import { withSessionLock } from "@/lib/auth/session-lock";
import { operationsAction } from "../operations.action";
import { EntityCombobox } from "./entity-combobox";
import { displayMoney } from "../money";
import { PricingQuoteField, WarehouseField } from "./parcel-pricing-fields";
import { normalizeParcelPhone, parcelFieldErrorMessages, type ParcelFieldErrors } from "../parcel-validation";
import type {
  Data,
  Failure,
  Operation,
  Page,
  Result,
  Row,
  Scope,
} from "../operations-contract";

export const valueText = (row: Row, field: string) =>
  typeof row[field] === "string" ? row[field] : "";
export const valueNumber = (row: Row, field: string) =>
  typeof row[field] === "number" ? row[field] : 0;
const states: Record<string, TranslationKey> = {
  NONE: "No return charge",
  ON_MERCHANT_HANDOFF: "Charge on merchant handoff",
  MERCHANT_ADDRESS: "Merchant address",
  OPERATIONAL_EVENT: "Operational record",
  VERIFIED_DELIVERY: "Verified delivery",
  VERIFIED_RETURN_HANDOFF: "Verified return handoff",
  READY_FOR_DISPATCH: "Ready for dispatch",
  PICKED_UP: "Picked up",
  RESCHEDULED: "Rescheduled",
  ON_HOLD: "On hold",
  RETURNED: "Returned",
  CREATED: "Created",
  RECEIVED_FROM_MERCHANT: "Received from merchant",
  AT_WAREHOUSE: "At warehouse",
  ASSIGNED: "Assigned to driver",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  FAILED_DELIVERY: "Delivery failed",
  RETURN_IN_PROGRESS: "Return in progress",
  RETURNED_TO_WAREHOUSE: "Returned to warehouse",
  RETURNED_TO_MERCHANT: "Returned to merchant",
  CANCELLED: "Cancelled",
  DRAFT: "Draft",
  FINALIZED: "Finalized",
  PAID: "Paid",
  NORMAL: "Normal",
  HIGH: "High",
  URGENT: "Urgent",
  MERCHANT: "Merchant custody",
  COMPANY: "Company custody",
  WAREHOUSE: "Warehouse custody",
  DRIVER: "Driver custody",
  CUSTOMER: "Customer custody",
  MANUAL_HANDOFF: "Manual handoff",
  HEADQUARTERS: "Company headquarters",
  CUSTOMER_REFUSED: "Customer refused",
  UNREACHABLE: "Customer unreachable",
  WRONG_ADDRESS: "Incorrect address",
  CUSTOMER_CANCELLED: "Customer cancellation",
  DAMAGED: "Damaged parcel",
  ATTEMPTS_EXHAUSTED: "Attempts exhausted",
  MERCHANT_REQUESTED: "Merchant requested return",
  OTHER: "Other reason",
  GOODS: "Goods",
  DELIVERY_FEE: "Delivery fees",
  RETURN_FEE: "Return fees",
  ADJUSTMENT: "Adjustment",
  REVERSAL: "Reversal",
  CASH: "Cash",
  BANK_TRANSFER: "Bank transfer",
  CARD: "Card",
};
export function StateLabel({ value }: { value: string }) {
  const { t } = useLocale();
  return <>{states[value] ? t(states[value]) : t("Not recorded")}</>;
}
export function StatusBadge({ value, children }: { value: string; children?: ReactNode }) {
  return <SharedStatusBadge value={value}>{children ?? <StateLabel value={value} />}</SharedStatusBadge>;
}

const errors: Record<Failure, TranslationKey> = {
  invalid:
    "Check required fields, amounts, currency and the current record state.",
  forbidden: "Your account cannot perform this operation.",
  changed: "Your company session changed. Reload before continuing.",
  "not-found": "This record was not found in your company.",
  conflict:
    "The record changed or this action was already recorded. Refresh to verify.",
  unavailable: "Operations are temporarily unavailable. Try again.",
  uncertain:
    "The result is uncertain. Close this dialog and refresh the record before trying again.",
  unauthenticated: "Please sign in again.",
};
export function ErrorState({
  status,
  retry,
  message,
}: {
  status: Failure;
  retry?: () => void;
  message?: TranslationKey;
}) {
  const { t } = useLocale();
  return <SharedErrorState title={t(message ?? errors[status])} action={retry && status !== "uncertain" ? <Button variant="outline" onClick={retry}>{t("Retry")}</Button> : undefined} />;
}
export function ReadState({
  result,
  retry,
  children,
}: {
  result: Result | null;
  retry: () => void;
  children: (data: Data) => ReactNode;
}) {
  const { t } = useLocale();
  return !result ? (
    <LoadingState>{t("Loading operations...")}</LoadingState>
  ) : result.status === "forbidden" ? (
    <NoAccess />
  ) : result.status !== "ready" ? (
    <ErrorState status={result.status} retry={retry} />
  ) : (
    children(result.data)
  );
}
export function Money({
  row,
  field,
  currency,
}: {
  row: Row;
  field: string;
  currency?: string;
}) {
  const { locale } = useLocale();
  return (
    <bdi dir="ltr" className="whitespace-nowrap tabular-nums">
      {displayMoney(
        valueText(row, field),
        currency ?? valueText(row, "currency"),
        locale,
      )}
    </bdi>
  );
}
export function DateTime({ value }: { value: unknown }) {
  const { locale } = useLocale();
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value)))
    return <>—</>;
  return (
    <time dir="ltr" dateTime={value} className="tabular-nums">
      {formatDateTime(value, locale)}
    </time>
  );
}
export function Pager({
  data,
  onPage,
}: {
  data: Page;
  onPage: (page: number) => void;
}) {
  const { t, locale } = useLocale();
  // A single page needs no paging controls.
  if (data.page <= 1 && !data.hasNext) return null;
  return (
    <nav
      aria-label={t("Pagination")}
      className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-surface px-4 py-3"
    >
      <Button
        variant="outline"
        disabled={data.page <= 1}
        onClick={() => onPage(data.page - 1)}
      >
        {t("Previous page")}
      </Button>
      <span className="text-xs tabular-nums text-muted-foreground">
        {t("Page")} {data.page.toLocaleString(locale)}
      </span>
      <Button
        variant="outline"
        disabled={!data.hasNext}
        onClick={() => onPage(data.page + 1)}
      >
        {t("Next page")}
      </Button>
    </nav>
  );
}
export type Column = { label: TranslationKey; render: (row: Row) => ReactNode };
export function DataTable({
  items,
  columns,
  empty = "No records.",
  actions,
}: {
  items: Row[];
  columns: Column[];
  empty?: TranslationKey;
  actions?: (row: Row) => ReactNode;
}) {
  const { t, locale } = useLocale();
  if (!items.length)
    return (
      <EmptyState title={t(empty)} hint={locale === "ar" ? "غيّر البحث أو الفلاتر، أو حدّث القائمة." : "Change the search or filters, or refresh the list."} action={<Button variant="outline" onClick={() => window.location.reload()}>{locale === "ar" ? "تحديث السجلات" : "Refresh records"}</Button>} />
    );
  return (
    <Table aria-label={columns.map((column) => t(column.label)).join(", ")}>
        <thead className="border-b bg-secondary text-xs leading-5 text-muted-foreground">
          <tr>
            {columns.map((column) => (
              <th
                scope="col"
                className="px-4 py-3 text-start font-semibold whitespace-nowrap"
                key={column.label}
              >
                {t(column.label)}
              </th>
            ))}
            {actions && (
              <th scope="col" className="px-4 py-3">
                <span className="sr-only">{t("View details")}</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {items.map((row) => (
            <tr key={row.id} className="align-middle transition-colors hover:bg-muted/70 focus-within:bg-primary-subtle motion-reduce:transition-none">
              {columns.map((column) => (
                <td
                  className="max-w-xs px-4 py-4 leading-6 break-words"
                  key={column.label}
                >
                  {column.render(row)}
                </td>
              ))}
              {actions && (
                <td className="px-4 py-3 text-end">{actions(row)}</td>
              )}
            </tr>
          ))}
        </tbody>
    </Table>
  );
}
export function DetailsGrid({
  entries,
}: {
  entries: { label: TranslationKey; value: ReactNode }[];
}) {
  const { t } = useLocale();
  return (
    <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
      {entries.map((entry) => (
        <div className="min-w-0" key={entry.label}>
          <dt className="text-xs text-muted-foreground">{t(entry.label)}</dt>
          <dd className="mt-1 break-words text-sm font-medium">
            {entry.value || "—"}
          </dd>
        </div>
      ))}
    </dl>
  );
}
export function Panel({
  title,
  children,
  action,
}: {
  title: TranslationKey;
  children: ReactNode;
  action?: ReactNode;
}) {
  const { t } = useLocale();
  return (
    <Card>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b pb-4">
        <h3 className="text-base font-semibold leading-6">{t(title)}</h3>
        {action}
      </div>
      {children}
    </Card>
  );
}
export function DetailLink({ href }: { href: string }) {
  const { t } = useLocale();
  return (
    <Button asChild variant="outline" size="sm">
      <Link href={href}>{t("View details")}</Link>
    </Button>
  );
}

export type Field = {
  name: string;
  label: TranslationKey;
  type?:
    | "text"
    | "tel"
    | "number"
    | "money"
    | "textarea"
    | "date"
    | "datetime-local"
    | "checkbox"
    | "pricing"
    | "warehouse";
  required?: boolean;
  signed?: boolean;
  value?: ScalarValue;
  min?: number;
  max?: number;
  options?: {
    value: string;
    label: TranslationKey | string;
    literal?: boolean;
  }[];
  lookup?: "merchants" | "drivers" | "parcels";
  /** Extra server-side filters for the lookup (e.g. eligible drivers only). */
  lookupQuery?: Record<string, string>;
  lookupLabel?: string;
  span?: boolean;
};
type ScalarValue = string | number | boolean | null;
const controlStyle =
  "min-h-10 w-full rounded-md border border-[var(--control-border)] bg-surface px-3 py-2 text-start text-sm focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50";
const lookupPlaceholders = {
  merchants: "Choose merchant",
  drivers: "Choose driver",
  parcels: "Choose parcel",
} as const;
export function EntityPicker({ scope, field, onChange }: { scope: Scope; field: Field; onChange?: (id: string) => void }) {
  const kind = field.lookup ?? "merchants";
  return <EntityCombobox scope={scope} kind={kind} name={field.name} label={field.label}
    placeholder={lookupPlaceholders[kind]} initialValue={String(field.value ?? "")}
    initialLabel={field.lookupLabel} required={field.required} query={field.lookupQuery} onChange={onChange} />;
}
function FormField({ field, scope, onSelectChange, onQuoteReadyChange, quoteRefresh, error }: { field: Field; scope: Scope; onSelectChange: (name: string, value: string) => void; onQuoteReadyChange: (ready: boolean) => void; quoteRefresh: number; error?: ParcelFieldErrors[string] }) {
  const { t } = useLocale();
  const id = useId();
  if (field.lookup) return <EntityPicker scope={scope} field={field} />;
  if (field.type === "pricing")
    return <PricingQuoteField scope={scope} field={field} onReadyChange={onQuoteReadyChange} refresh={quoteRefresh} />;
  if (field.type === "warehouse")
    return <WarehouseField scope={scope} field={field} />;
  const common = {
    id,
    name: field.name,
    required: field.required,
    defaultValue:
      typeof field.value === "boolean" || field.value === null
        ? undefined
        : field.value,
    className: controlStyle,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? `${id}-error` : undefined,
  };
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>
        {t(field.label)}
        {!field.required && field.type !== "checkbox" && (
          <span className="ms-1 font-normal text-muted-foreground">
            ({t("Optional")})
          </span>
        )}
      </Label>
      {field.options ? (
        <Select {...common} onChange={event => onSelectChange(field.name, event.target.value)}>
          {!field.required && <option value="">—</option>}
          {field.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.literal
                ? option.label
                : t(option.label as TranslationKey)}
            </option>
          ))}
        </Select>
      ) : field.type === "checkbox" ? (
        <input
          id={id}
          name={field.name}
          type="checkbox"
          defaultChecked={field.value === true}
          className="ms-3 size-5 align-middle accent-brand-navy"
        />
      ) : field.type === "textarea" ? (
        <textarea {...common} maxLength={4000} rows={3} />
      ) : field.type === "date" || field.type === "datetime-local" ? (
        <LocalizedDateInput {...common} type={field.type} />
      ) : (
        <Input
          {...common}
          type={field.type === "money" ? "text" : (field.type ?? "text")}
          inputMode={field.type === "money" ? "decimal" : undefined}
          pattern={
            field.type === "money"
              ? `${field.signed ? "-?" : ""}[0-9]+(\\.[0-9]{1,3})?`
              : undefined
          }
          min={field.min}
          max={field.max}
          step={field.type === "number" ? "any" : undefined}
          maxLength={field.type === "money" ? 24 : 1000}
        />
      )}
      {error && <p id={`${id}-error`} role="alert" className="text-sm text-danger-foreground">{t(parcelFieldErrorMessages[error])}</p>}
    </div>
  );
}
const receiving = (status: string) =>
  status === "RECEIVED_FROM_MERCHANT" || status === "AT_WAREHOUSE";
export function OperationDialog({
  title,
  scope,
  operation,
  fields = [],
  onClose,
  onSaved,
  description,
  children,
  confirmLabel = "Save",
  financial = false,
  messages,
}: {
  title: TranslationKey;
  scope: Scope;
  operation: Operation;
  fields?: Field[];
  onClose: () => void;
  onSaved: (data: Data, input: Record<string, unknown>) => void;
  description?: TranslationKey;
  children?: ReactNode;
  confirmLabel?: TranslationKey;
  financial?: boolean;
  /** Task-specific wording for failures the generic text would hide. */
  messages?: Partial<Record<Failure, TranslationKey>>;
}) {
  const { t } = useLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const busy = useRef(false);
  const active = useRef(true);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [requestId] = useState(() => crypto.randomUUID());
  const [reason, setReason] = useState("");
  const [outcome, setOutcome] = useState("");
  const [quoteReady, setQuoteReady] = useState(false);
  const [quoteRefresh, setQuoteRefresh] = useState(0);
  const [fieldErrors, setFieldErrors] = useState<ParcelFieldErrors>({});
  const handleQuoteReadyChange = useCallback((ready: boolean) => {
    setQuoteReady(ready);
    if (!ready) return;
    setFieldErrors(current => {
      if (!current.pricingVersion) return current;
      const remaining = { ...current };
      delete remaining.pricingVersion;
      return remaining;
    });
    setResult(current =>
      current?.status === "invalid" && current.fieldErrors?.pricingVersion && Object.keys(current.fieldErrors).length === 1
        ? null
        : current,
    );
  }, []);
  const requiresQuote = fields.some(field => field.type === "pricing");
  const [targetStatus, setTargetStatus] = useState(
    fields.find((field) => field.name === "status")?.options?.[0]?.value ?? "",
  );
  useEffect(() => {
    active.current = true;
    dialog.current?.showModal();
    return () => {
      active.current = false;
    };
  }, []);
  async function submit(form: HTMLFormElement) {
    if (busy.current || result?.status === "uncertain") return;
    const formData = new FormData(form);
    const currentQuoteKey = ["merchantId", "zoneId", "finalCustomerAmount"].map(name => String(formData.get(name) ?? "").trim()).join("|");
    if (requiresQuote && (!quoteReady || !formData.get("pricingVersion") || formData.get("_pricingQuoteKey") !== currentQuoteKey)) return;
    const input: Record<string, unknown> = {
      ...operation.input,
      ...(financial ? { idempotencyKey: requestId } : {}),
    };
    for (const field of fields) {
      if (field.type === "warehouse" && !receiving(targetStatus)) continue;
      if (field.type === "pricing")
        input.pricingVersion = String(formData.get("pricingVersion") ?? "");
      const raw = String(formData.get(field.name) ?? "").trim();
      input[field.name] =
        field.type === "checkbox"
          ? formData.has(field.name)
          : field.type === "number"
            ? raw
              ? Number(raw)
              : null
            : field.type === "datetime-local"
              ? raw
                ? new Date(raw).toISOString()
                : null
              : raw || null;
    }
    const errors: ParcelFieldErrors = {};
    if (operation.resource === "parcels" && (operation.action === "create" || operation.action === "edit")) {
      for (const name of ["recipientPhone", "secondaryPhone"]) {
        if (typeof input[name] !== "string") continue;
        const phone = normalizeParcelPhone(input[name]);
        if (phone) input[name] = phone;
        else errors[name] = "phone";
      }
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length) {
      form.querySelector<HTMLInputElement>(`[name="${Object.keys(errors)[0]}"]`)?.focus();
      return;
    }
    if (!form.reportValidity()) return;
    busy.current = true;
    setPending(true);
    setResult(null);
    try {
      const next = await withSessionLock(() =>
        operationsAction(scope, { ...operation, input }),
      );
      if (!active.current) return;
      if (next.status === "ready") onSaved(next.data, input);
      else {
        setResult(next);
        setFieldErrors(next.fieldErrors ?? {});
        if (next.fieldErrors?.pricingVersion) {
          setQuoteReady(false);
          setQuoteRefresh(value => value + 1);
        }
      }
    } catch (error) {
      unstable_rethrow(error);
      if (active.current) setResult({ status: "uncertain" });
    } finally {
      busy.current = false;
      if (active.current) setPending(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(event) => {
        if (pending) event.preventDefault();
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-2xl overflow-hidden rounded-xl border bg-surface p-0 text-foreground shadow-lg backdrop:bg-sidebar-navy/55"
    >
      <div className="flex max-h-[90dvh] min-w-0 flex-col">
        <div className="shrink-0 border-b px-5 py-5 sm:px-6">
          <h2 id={titleId} className="text-lg font-semibold leading-7">
            {t(title)}
          </h2>
        </div>
        <form noValidate
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
          onSubmit={(event) => {
            event.preventDefault();
            void submit(event.currentTarget);
          }}
        >
          <div className="min-h-0 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6 sm:py-6">
            {description && (
              <p className="mb-5 text-sm leading-6 text-muted-foreground">
                {t(description)}
              </p>
            )}
            {financial && (
              <p className="mb-5 rounded-md border border-warning-border bg-warning-background p-3 text-sm leading-6">
                {t("This action creates a permanent financial audit record.")}
              </p>
            )}
            {children}
            <fieldset
              disabled={pending || result?.status === "uncertain"}
              className="grid min-w-0 gap-5 sm:grid-cols-2"
            >
              {fields
                .filter(
                  (field) =>
                    field.type !== "warehouse" || receiving(targetStatus),
                )
                .map((field) => (
                <div className={field.span ? "sm:col-span-2" : ""} key={field.name}>
                  <FormField
                    error={fieldErrors[field.name]}
                    onQuoteReadyChange={handleQuoteReadyChange}
                    quoteRefresh={quoteRefresh}
                    field={{
                      ...field,
                      required:
                        field.required ||
                        (field.name === "note" &&
                          (reason === "OTHER" ||
                            targetStatus === "FAILED_DELIVERY" ||
                            targetStatus === "CANCELLED")) ||
                        (field.name === "reason" && outcome === "FAILED"),
                    }}
                    scope={scope}
                    onSelectChange={(name, value) => {
                      if (name === "reason") setReason(value);
                      if (name === "outcome") setOutcome(value);
                      if (name === "status") setTargetStatus(value);
                    }}
                  />
                  {(field.lookup || field.type === "pricing") && (fieldErrors[field.name] || (field.type === "pricing" && fieldErrors.pricingVersion)) && <p role="alert" className="mt-2 text-sm text-danger-foreground">{t(parcelFieldErrorMessages[field.type === "pricing" && fieldErrors.pricingVersion ? "quote" : fieldErrors[field.name]])}</p>}
                </div>
              ))}
            </fieldset>
            {result && result.status !== "ready" && !Object.keys(fieldErrors).length && (
              <div className="mt-5">
                <ErrorState
                  status={result.status}
                  message={messages?.[result.status]}
                />
              </div>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap justify-end gap-3 border-t bg-surface px-5 py-4 sm:px-6">
            {requiresQuote && !quoteReady && <p role="status" className="w-full text-sm text-muted-foreground">{t("Wait for a current price quote before saving.")}</p>}
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => dialog.current?.close()}
            >
              {t("Cancel")}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={pending || result?.status === "uncertain" || (requiresQuote && !quoteReady)}
            >
              {t(pending ? "Saving..." : confirmLabel)}
            </Button>
          </div>
        </form>
      </div>
    </dialog>
  );
}

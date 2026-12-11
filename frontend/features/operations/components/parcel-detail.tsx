"use client";
import { BUSINESS_TIME_ZONE, compareInstantsDesc } from "@/lib/date-time";
import { formatTrackingNumber } from "@/lib/tracking-number";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { ChevronDown, MapPin, MessageCircle, Phone } from "lucide-react";
import { Breadcrumb } from "@/components/ui/breadcrumb";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Stepper } from "@/components/ui/stepper";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { useLocale, type TranslationKey } from "@/lib/i18n";
import { useOperations } from "../use-operations";
import { useProtectedSession } from "@/features/auth/session/session-context";
import { CustodyBadge, CustodyOverrideDialog } from "@/features/custody/custody-override-dialog";
import { awaitingNoteAfter, canOverrideCustody } from "@/features/custody/custody-model";
import { actorText, describeHistory } from "../parcel-history";
import type { Data, Failure, Operation, Scope } from "../operations-contract";
import { parcelMenuActions, parcelPrimaryAction, parcelProgress, type ParcelAction } from "../parcel-actions";
import { mapsHref, telHref, whatsappHref } from "../parcel-contact";
import {
  OperationsWorkspace,
  type Permissions,
} from "./operations-workspace";
import {
  DataTable,
  DateTime,
  DetailsGrid,
  Money,
  OperationDialog,
  Pager,
  Panel,
  ReadState,
  StateLabel,
  StatusBadge,
  valueNumber,
  valueText,
  type Field,
} from "./operations-ui";
import {
  attemptFields,
  deliveryCollectionFields,
  locationFields,
  paymentFields,
  assignmentFields,
  returnFields,
  statusChangeFields,
} from "./operation-forms";

const DeliveryMap = dynamic(() => import("@/features/company-hq/hq-map"), { ssr: false });
type ParcelData = Extract<Data, { kind: "parcel" }>;

/** Recipient phone with Call (tel:) and WhatsApp (wa.me) links for the stored E.164 number. */
function ContactPhone({ phone }: { phone: string }) {
  const { t } = useLocale();
  const call = telHref(phone), whatsapp = whatsappHref(phone);
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-2">
      <bdi dir="ltr">{phone || "—"}</bdi>
      {call && (
        <Button asChild variant="outline" size="sm">
          <a href={call} aria-label={t("parcelPage.callRecipient", { phone })}>
            <Phone aria-hidden="true" className="size-4" />
            {t("parcelPage.call")}
          </a>
        </Button>
      )}
      {whatsapp && (
        <Button asChild variant="outline" size="sm">
          <a href={whatsapp} target="_blank" rel="noopener noreferrer" aria-label={t("parcelPage.whatsappRecipient", { phone })}>
            <MessageCircle aria-hidden="true" className="size-4" />
            {t("parcelPage.whatsapp")}
          </a>
        </Button>
      )}
    </span>
  );
}

type Dialog = {
  title: TranslationKey;
  operation: Operation;
  fields: Field[];
  financial?: boolean;
  description?: TranslationKey;
  messages?: Partial<Record<Failure, TranslationKey>>;
  retryUncertain?: boolean;
  children?: ReactNode;
};
export function ParcelDetail({ id }: { id: string }) {
  return (
    <OperationsWorkspace>
      {(scope, permissions) => (
        <ParcelContent
          key={`${scope.userId}:${scope.companyId}:${id}`}
          id={id}
          scope={scope}
          permissions={permissions}
        />
      )}
    </OperationsWorkspace>
  );
}
function ParcelContent({
  id,
  scope,
  permissions,
}: {
  id: string;
  scope: Scope;
  permissions: Permissions;
}) {
  const { t, tMessage, locale } = useLocale();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { result, retry } = useOperations(scope, { resource: "parcels", id });
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [saved, setSaved] = useState(false);
  const [historyVersion, setHistoryVersion] = useState(0);
  const { user } = useProtectedSession();
  // OD-234: the override dialog, its result, and the last staff move (B3 note).
  const [overriding, setOverriding] = useState(false);
  const [overridden, setOverridden] = useState(false);
  const [lastMove, setLastMove] = useState<Operation | null>(null);
  const ready = result?.status === "ready" && result.data.kind === "parcel" ? result.data : null;

  function dialogFor(action: ParcelAction, data: ParcelData): Dialog | null {
    const parcel = data.parcel, revision = valueNumber(parcel, "revision");
    const parcelDialog = (title: TranslationKey, kind: Operation["action"], fields: Field[]): Dialog => ({
      title, operation: { resource: "parcels", id, action: kind, input: { revision } }, fields,
    });
    switch (action.kind) {
      case "transition":
        return parcelDialog(action.label, "transition", statusChangeFields([action.status]));
      case "statusChange":
        return parcelDialog("Change status", "transition", statusChangeFields(action.statuses));
      case "assign":
        return parcelDialog("Assign parcel", "assignment", assignmentFields(typeof parcel.workerId === "string" ? parcel.workerId : null, valueText(parcel, "workerName")));
      case "attempt":
        return {
          ...parcelDialog("Record attempt", "attempts", attemptFields(data.deliveryRequiresCollection)),
          ...(data.deliveryRequiresCollection && !data.actions.transitions.includes("DELIVERED")
            ? { description: "Delivery requires the company admin to record the collection." as const }
            : {}),
        };
      case "deliverWithCollection":
        // OD-156: the amount is the server's total, never typed or computed here.
        return {
          title: "Confirm delivery and record collection",
          description: "Record the full amount the customer paid. Partial payments aren't accepted.",
          financial: true,
          retryUncertain: true,
          messages: { uncertain: "We couldn't confirm the result. You can retry safely; the same request is sent again." },
          operation: {
            resource: "parcels",
            id,
            action: "transition",
            input: {
              revision,
              status: "DELIVERED",
              amount: valueText(parcel, "expectedCustomerTotal"),
              currency: valueText(parcel, "currency"),
            },
          },
          fields: deliveryCollectionFields(),
          children: (
            <div className="mb-5">
              <DetailsGrid entries={[{ label: "Amount to collect", value: <Money row={parcel} field="expectedCustomerTotal" /> }]} />
            </div>
          ),
        };
      case "location":
        return parcelDialog("Record custody / location", "location", locationFields(valueText(parcel, "custody"), permissions.manageParcels));
      case "startReturn":
        return { title: "Initiate return", description: "Explanation required for Other.", operation: { resource: "returns", action: "create", input: { parcelId: id, revision } }, fields: returnFields() };
      case "advanceReturn":
        return data.returnRecord
          ? { title: action.label, operation: { resource: "returns", id: data.returnRecord.id, action: "transition", input: { revision, status: action.status } }, fields: [{ name: "note", label: "Note", type: "textarea", span: true }] }
          : null;
      case "edit":
        return null;
    }
  }
  function run(action: ParcelAction, data: ParcelData) {
    if (action.kind === "edit") return router.push(`/app/parcels/${id}/edit`);
    const next = dialogFor(action, data);
    if (next) setDialog(next);
  }

  // "Continue return" from the list opens the pending return action directly (details only).
  const wantsReturn = searchParams.get("continueReturn") === "1";
  const [continued, setContinued] = useState(false);
  if (wantsReturn && !continued && ready) {
    setContinued(true);
    const action = [parcelPrimaryAction(context(ready)), ...parcelMenuActions(context(ready))].find((item) => item?.kind === "advanceReturn");
    const next = action ? dialogFor(action, ready) : null;
    if (next) setDialog(next);
  }
  useEffect(() => {
    if (wantsReturn && continued) router.replace(`/app/parcels/${id}`, { scroll: false });
  }, [wantsReturn, continued, router, id]);
  function context(data: ParcelData) {
    const parcel = data.parcel;
    return {
      status: valueText(parcel, "status"),
      actions: data.actions,
      permissions,
      editable: permissions.manageParcels && parcel.status === "CREATED" && parcel.pricingMode === "FINAL_INCLUSIVE",
      deliveryRequiresCollection: data.deliveryRequiresCollection,
    };
  }

  return (
    <ReadState result={result} retry={retry}>
      {(data) => {
        if (data.kind !== "parcel") return null;
        const parcel = data.parcel,
          status = valueText(parcel, "status");
        const tracking = formatTrackingNumber(valueText(parcel, "trackingNumber"));
        const primary = parcelPrimaryAction(context(data));
        const menu = parcelMenuActions(context(data));
        const progress = parcelProgress(status);
        const phone = valueText(parcel, "recipientPhone"),
          secondary = valueText(parcel, "secondaryPhone");
        const latitude = typeof parcel.latitude === "number" ? parcel.latitude : null,
          longitude = typeof parcel.longitude === "number" ? parcel.longitude : null;
        const maps = mapsHref(latitude, longitude);
        const driverName = data.worker ? valueText(data.worker, "fullName") : "";
        return (
          <>
            <Breadcrumb
              label={t("parcelPage.breadcrumb")}
              items={[
                { label: t("parcelPage.parcels"), href: "/app/parcels" },
                tracking ? { label: tracking, dir: "ltr" } : { label: t("Parcel details") },
              ]}
            />
            <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 space-y-2">
                <h2 className="flex min-w-0 flex-wrap items-center gap-3 text-xl font-semibold leading-7 text-brand-navy">
                  <bdi dir="ltr">{tracking || "—"}</bdi>
                  <StatusBadge value={status} />
                  <CustodyBadge info={data.custody} />
                </h2>
                {data.merchant && (
                  <Link
                    className="inline-block max-w-full break-words text-sm text-brand-navy-hover underline"
                    href={`/app/merchants/${data.merchant.id}`}
                  >
                    {valueText(data.merchant, "name")}
                  </Link>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" onClick={retry}>
                  {t("Refresh")}
                </Button>
                {menu.length > 0 && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline">
                        {t("parcelPage.moreActions")}
                        <ChevronDown aria-hidden="true" className="size-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="max-h-[min(20rem,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto">
                      {menu.map((item) => (
                        <DropdownMenuItem key={`${item.kind}:${item.label}`} onSelect={() => run(item, data)} className="flex min-h-10 cursor-pointer items-center rounded-sm px-3 text-sm outline-none focus:bg-secondary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                          {t(item.label)}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                {canOverrideCustody(data.custody, user.role) && (
                  <Button variant="outline" onClick={() => { setOverridden(false); setOverriding(true); }}>
                    {t("custody.overrideAction")}
                  </Button>
                )}
                {primary && (
                  <Button variant="primary" onClick={() => run(primary, data)}>
                    {t(primary.label)}
                  </Button>
                )}
              </div>
            </div>
            {progress && (
              <div className="mb-6 rounded-lg border bg-surface p-5">
                <Stepper
                  label={t("parcelPage.progress")}
                  steps={progress.map((step) => ({ label: t(step.label), state: step.state }))}
                  stateLabels={{ done: t("parcelPage.stepDone"), current: t("parcelPage.stepCurrent"), upcoming: t("parcelPage.stepUpcoming") }}
                />
              </div>
            )}
            {saved && (
              <p
                role="status"
                className="mb-5 rounded-md border border-success-border bg-success-subtle p-3 text-sm"
              >
                {t("Saved successfully.")}
              </p>
            )}
            {overridden && (
              <p role="status" className="mb-5 rounded-md border border-success-border bg-success-subtle p-3 text-sm">
                {t("custody.overrideDone")}
              </p>
            )}
            {/* B3 (OD-234): after a move to the driver with the switch on; nothing is blocked. */}
            {awaitingNoteAfter(lastMove, data.custody) && (
              <p role="status" className="mb-5 rounded-md border border-in-progress-border bg-in-progress-background p-3 text-sm text-in-progress">
                {t("custody.awaitingNote")}
              </p>
            )}
            {permissions.manageParcels &&
              status === "FAILED_DELIVERY" &&
              parcel.custody === "DRIVER" && (
                <p className="mb-5 text-sm text-muted-foreground">
                  {t(
                    "Record warehouse handback before assigning a different driver.",
                  )}
                </p>
              )}
            {/* OD-156: delivery waits for a Company Admin to record the collection. */}
            {permissions.manageParcels &&
              status === "OUT_FOR_DELIVERY" &&
              data.deliveryRequiresCollection &&
              !data.actions.transitions.includes("DELIVERED") && (
                <p className="mb-5 text-sm text-muted-foreground">
                  {t("Delivery requires the company admin to record the collection.")}
                </p>
              )}
            <div className="grid min-w-0 gap-6 lg:grid-cols-2">
              <Panel title="Recipient">
                <DetailsGrid
                  entries={[
                    {
                      label: "Recipient name",
                      value: valueText(parcel, "recipientName"),
                    },
                    {
                      label: "Recipient phone",
                      value: <ContactPhone phone={phone} />,
                    },
                    {
                      label: "Secondary phone",
                      value: secondary ? <ContactPhone phone={secondary} /> : "",
                    },
                    {
                      label: "Delivery address",
                      value: valueText(parcel, "destination"),
                    },
                    {
                      label: "parcelPage.localityLabel",
                      value: valueText(parcel, "destinationLocality"),
                    },
                    {
                      label: "parcelPage.landmarkLabel",
                      value: valueText(parcel, "destinationLandmark"),
                    },
                    {
                      label: "City / region",
                      value: valueText(parcel, "city"),
                    },
                    {
                      label: "Delivery instructions",
                      value: valueText(parcel, "instructions"),
                    },
                    {
                      label: "Customer notes",
                      value: valueText(parcel, "customerNotes"),
                    },
                    {
                      label: "Merchant reference",
                      value: valueText(parcel, "merchantReference"),
                    },
                  ]}
                />
                <div className="mt-5 space-y-3">
                  {latitude !== null && longitude !== null ? (
                    <DeliveryMap
                      initial={{ latitude, longitude }}
                      interactive={false}
                      label={t("parcelPage.deliveryMap")}
                      className="h-40"
                    />
                  ) : (
                    <p className="text-sm text-muted-foreground">{t("parcelPage.noPin")}</p>
                  )}
                  {maps && (
                    <Button asChild variant="outline" size="sm">
                      <a href={maps} target="_blank" rel="noopener noreferrer">
                        <MapPin aria-hidden="true" className="size-4" />
                        {t("parcelPage.openMaps")}
                      </a>
                    </Button>
                  )}
                </div>
              </Panel>
              <div className="min-w-0 space-y-6">
                <Panel
                  title="parcelPage.driver"
                  action={
                    !driverName && data.actions.assign && primary?.kind !== "assign" ? (
                      <Button variant="outline" size="sm" onClick={() => run({ kind: "assign", label: "Assign driver" }, data)}>
                        {t("Assign driver")}
                      </Button>
                    ) : undefined
                  }
                >
                  <p className="text-sm font-medium">
                    {driverName || (parcel.workerId ? t("Assigned to driver") : t("parcelPage.notAssigned"))}
                  </p>
                </Panel>
                <Panel title="parcelPage.whereNow">
                  <DetailsGrid
                    entries={[
                      {
                        label: "parcelPage.currentPlace",
                        value:
                          tMessage(valueText(parcel, "locationLabel")) ||
                          t("Location not available"),
                      },
                      {
                        label: "Custody",
                        value: (
                          <StateLabel value={valueText(parcel, "custody")} />
                        ),
                      },
                      {
                        label: "parcelPage.basedOn",
                        value: (
                          <StateLabel
                            value={valueText(parcel, "locationSource")}
                          />
                        ),
                      },
                      {
                        label: "Recorded at",
                        value: <DateTime value={parcel.locationUpdatedAt} />,
                      },
                      {
                        label: "Responsible staff",
                        value:
                          data.responsibleActor &&
                          actorText(data.responsibleActor, locale),
                      },
                    ]}
                  />
                  {data.custody?.override && (
                    <p className="mt-4 break-words text-sm text-muted-foreground">
                      {t("custody.overrideMeta", {
                        reason: data.custody.override.reason ?? "—",
                        actor: actorText(data.custody.override.actor, locale),
                      })}
                    </p>
                  )}
                  <p className="mt-5 text-xs leading-6 text-muted-foreground">
                    {t("Operational location is a staff record, not live GPS.")}
                  </p>
                </Panel>
              </div>
              <Panel title="Parcel description">
                <DetailsGrid
                  entries={[
                    {
                      label: "Parcel description",
                      value: valueText(parcel, "description"),
                    },
                    { label: "Pieces", value: parcel.pieces },
                    { label: "Weight (kg)", value: parcel.weight },
                    {
                      label: "Priority",
                      value: (
                        <StateLabel value={valueText(parcel, "priority")} />
                      ),
                    },
                    {
                      label: "Scheduled delivery",
                      value: <DateTime value={parcel.scheduledAt} timeZone={BUSINESS_TIME_ZONE} />,
                    },
                    {
                      label: "Internal notes",
                      value: valueText(parcel, "notes"),
                    },
                  ]}
                />
              </Panel>
              <Panel title="COD & collections">
                <DetailsGrid
                  entries={[
                    {
                      label:
                        parcel.pricingMode === "FINAL_INCLUSIVE"
                          ? "Final customer payable"
                          : "COD goods amount",
                      value: <Money row={parcel} field="codAmount" />,
                    },
                    {
                      label: "Expected customer total",
                      value: (
                        <Money row={parcel} field="expectedCustomerTotal" />
                      ),
                    },
                    {
                      label: "Delivery fees",
                      value: <Money row={parcel} field="deliveryFee" />,
                    },
                    {
                      label: "Additional service fee",
                      value: <Money row={parcel} field="serviceFee" />,
                    },
                    {
                      label: "Fee payer",
                      value: t(
                        parcel.feePayer === "CUSTOMER"
                          ? "Customer pays"
                          : "Merchant pays",
                      ),
                    },
                    {
                      label: "Status",
                      value: t(
                        data.collection
                          ? "Collection recorded"
                          : "Not collected",
                      ),
                    },
                    {
                      label: "Collected amount",
                      value: data.collection ? (
                        <Money row={data.collection} field="amount" />
                      ) : (
                        "—"
                      ),
                    },
                    {
                      label: "Record cash remittance",
                      value: t(
                        data.collection?.remittedAt
                          ? "Remitted to company"
                          : "Unremitted",
                      ),
                    },
                  ]}
                />
                <p className="mt-4 text-xs leading-6 text-muted-foreground">
                  {t("Collection and remittance are separate recorded events.")}
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  {permissions.collect &&
                    status === "DELIVERED" &&
                    parcel.collectionRequired !== false &&
                    !data.collection && (
                      <Button
                        onClick={() =>
                          setDialog({
                            title: "Record COD collection",
                            financial: true,
                            description:
                              "Record the full amount collected from the customer. Partial amounts aren't supported.",
                            operation: {
                              resource: "collections",
                              action: "create",
                              input: { parcelId: id },
                            },
                            fields: paymentFields(
                              valueText(parcel, "expectedCustomerTotal"),
                            ),
                          })
                        }
                      >
                        {t("Record COD collection")}
                      </Button>
                    )}
                  {permissions.remit &&
                    data.collection &&
                    !data.collection.remittedAt && (
                      <Button
                        variant="outline"
                        onClick={() =>
                          setDialog({
                            title: "Record cash remittance",
                            financial: true,
                            operation: {
                              resource: "collections",
                              id: data.collection!.id,
                              action: "remittance",
                            },
                            fields: paymentFields(
                              valueText(data.collection!, "amount"),
                            ),
                          })
                        }
                      >
                        {t("Record cash remittance")}
                      </Button>
                    )}
                </div>
              </Panel>
            </div>
            {data.returnRecord && (
              <div id="return" className="my-6">
                <Panel title="Returns">
                  <DetailsGrid
                    entries={[
                      {
                        label: "Return reason",
                        value: (
                          <StateLabel
                            value={valueText(data.returnRecord, "reason")}
                          />
                        ),
                      },
                      {
                        label: "Status",
                        value: (
                          <StatusBadge
                            value={valueText(data.returnRecord, "status")}
                          />
                        ),
                      },
                      {
                        label: "Note",
                        value: valueText(data.returnRecord, "note"),
                      },
                      {
                        label: "Return fee",
                        value: (
                          <Money
                            row={
                              parcel.returnFeePolicy === "NONE"
                                ? { ...parcel, returnFee: "0" }
                                : parcel
                            }
                            field="returnFee"
                          />
                        ),
                      },
                      {
                        label: "Return fee policy",
                        value: (
                          <StateLabel
                            value={valueText(parcel, "returnFeePolicy")}
                          />
                        ),
                      },
                    ]}
                  />
                </Panel>
              </div>
            )}
            <div className="mt-6 space-y-6">
              <ParcelTimeline
                key={historyVersion}
                id={id}
                scope={scope}
                currency={valueText(parcel, "currency")}
              />
              <Panel title="Delivery attempts">
                <DataTable
                  items={data.attempts}
                  columns={[
                    {
                      label: "Recorded at",
                      render: (row) => <DateTime value={row.createdAt} />,
                    },
                    {
                      label: "Attempt outcome",
                      render: (row) =>
                        t(
                          row.outcome === "DELIVERED"
                            ? "Successful delivery"
                            : "Failed attempt",
                        ),
                    },
                    {
                      label: "Reason",
                      render: (row) => valueText(row, "reason"),
                    },
                    { label: "Note", render: (row) => valueText(row, "note") },
                  ]}
                />
              </Panel>
            </div>
            {dialog && (
              <OperationDialog
                {...dialog}
                scope={scope}
                onClose={() => {
                  setDialog(null);
                  retry();
                }}
                onSaved={(_saved, input) => {
                  setLastMove({ ...dialog.operation, input });
                  setDialog(null);
                  setSaved(true);
                  retry();
                  setHistoryVersion((value) => value + 1);
                }}
              />
            )}
            {overriding && (
              <CustodyOverrideDialog
                scope={scope}
                parcelId={id}
                revision={valueNumber(parcel, "revision")}
                onClose={() => setOverriding(false)}
                onSaved={() => {
                  setOverriding(false);
                  setOverridden(true);
                  setLastMove(null);
                  retry();
                  setHistoryVersion((value) => value + 1);
                }}
              />
            )}
          </>
        );
      }}
    </ReadState>
  );
}
function ParcelTimeline({
  id,
  scope,
  currency,
}: {
  id: string;
  scope: Scope;
  currency: string;
}) {
  const { t, locale } = useLocale();
  const [page, setPage] = useState(1);
  const history = useOperations(scope, {
    resource: "events",
    id,
    query: { page: String(page), pageSize: "25" },
  });
  return (
    <Panel title="Activity timeline">
      <ReadState result={history.result} retry={history.retry}>
        {(data) =>
          data.kind === "history" ? (
            <>
              {data.data.items.length ? (
                <ol className="min-w-0 space-y-6 border-s-2 border-border ps-5">
                  {/* Newest first by instant (OD-152); a stable sort keeps the server's tie order. */}
                  {[...data.data.items].sort((a, b) => compareInstantsDesc(a.occurredAt, b.occurredAt)).map((event) => {
                    const line = describeHistory(event, locale, currency);
                    return (
                      <li key={event.id} className="relative min-w-0">
                        <span
                          aria-hidden="true"
                          className="absolute top-1.5 -start-[26px] size-2.5 rounded-full bg-primary"
                        />
                        <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-1">
                          <p className="min-w-0 flex-1 break-words text-sm font-medium leading-6">
                            {line.sentence}
                          </p>
                          <span className="shrink-0 text-xs leading-6 text-muted-foreground">
                            <DateTime value={event.occurredAt} />
                          </span>
                        </div>
                        {line.status && (
                          <div className="mt-2">
                            <StatusBadge value={line.status} />
                          </div>
                        )}
                        {line.changes.length > 0 && (
                          <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
                            {line.changes.map((change) => (
                              <li
                                key={change.label}
                                className="break-words leading-6"
                              >
                                <span className="font-medium text-foreground">
                                  {change.label}:
                                </span>{" "}
                                {change.from} {locale === "ar" ? "←" : "→"}{" "}
                                {change.to}
                              </li>
                            ))}
                          </ul>
                        )}
                        {line.details.map((detail) => (
                          <p
                            key={detail}
                            className="mt-2 whitespace-pre-wrap break-words text-sm text-muted-foreground"
                          >
                            {detail}
                          </p>
                        ))}
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <EmptyState
                  title={t("No activity recorded.")}
                  hint={t(
                    "Your parcel distribution will appear as parcels are recorded.",
                  )}
                  action={
                    <Button variant="outline" onClick={history.retry}>
                      {t("Refresh")}
                    </Button>
                  }
                />
              )}
              <Pager data={data.data} onPage={setPage} />
            </>
          ) : null
        }
      </ReadState>
    </Panel>
  );
}

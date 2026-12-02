"use client";
import Link from "next/link";
import { useState, type ReactElement, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { useCompanyCurrency } from "@/features/auth/session/session-context";
import { BUSINESS_TIME_ZONE } from "@/lib/date-time";
import { useLocale } from "@/lib/i18n";
import type { Row, Scope } from "../../operations-contract";
import { useOperations } from "../../use-operations";
import {
  DataTable,
  DateTime,
  Money,
  OperationDialog,
  Pager,
  Panel,
  ReadState,
  StateLabel,
  valueText,
  type Field,
} from "../operations-ui";

/**
 * Finance tab. OD-13: no money of any kind before the merchant is ACTIVE, so a PENDING
 * merchant shows a one-line reason instead of adjustment actions (the server rejects them too).
 */
export function MerchantFinance({
  id,
  scope,
  balances,
  active,
  editable,
  onChanged,
}: {
  id: string;
  scope: Scope;
  balances: Row[];
  active: boolean;
  editable: boolean;
  onChanged: () => void;
}) {
  const { t } = useLocale();
  const [dialog, setDialog] = useState<{ row?: Row } | null>(null);
  const canAdjust = editable && active;
  const recordAdjustment = canAdjust && (
    <Button variant="outline" onClick={() => setDialog({})}>
      {t("Record adjustment")}
    </Button>
  );
  const viewParcels = (
    <Button asChild variant="outline">
      <Link href={`/app/parcels?merchantId=${id}`}>{t("merchantDetail.action.VIEW_PARCELS")}</Link>
    </Button>
  );
  return (
    <div className="space-y-6">
      {!active && editable && (
        <p className="rounded-md border bg-muted p-3 text-sm">{t("merchantDetail.financePending")}</p>
      )}
      {balances.length === 0 ? (
        <EmptyState
          title={t("merchantDetail.financeEmpty")}
          hint={t("merchantDetail.financeEmptyHint")}
          action={recordAdjustment || viewParcels}
        />
      ) : (
        <>
          <Panel
            title="Balance"
            action={
              <Button asChild variant="outline">
                <Link href={`/app/settlements?merchantId=${id}`}>{t("merchantDetail.settlements")}</Link>
              </Button>
            }
          >
            <DataTable
              items={balances.map((row) => ({ ...row, id: valueText(row, "currency") }))}
              columns={[
                { label: "Outstanding balance", render: (row) => <Money compact row={row} field="balance" /> },
                { label: "Eligible for settlement", render: (row) => <Money compact row={row} field="eligible" /> },
                { label: "Previously paid", render: (row) => <Money compact row={row} field="paid" /> },
              ]}
            />
          </Panel>
          <MerchantStatement
            id={id}
            scope={scope}
            canAdjust={canAdjust}
            action={recordAdjustment}
            onReverse={(row) => setDialog({ row })}
            empty={viewParcels}
          />
        </>
      )}
      {dialog && (
        <AdjustmentDialog
          id={id}
          scope={scope}
          row={dialog.row}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            onChanged();
          }}
        />
      )}
    </div>
  );
}

function MerchantStatement({
  id,
  scope,
  canAdjust,
  action,
  onReverse,
  empty,
}: {
  id: string;
  scope: Scope;
  canAdjust: boolean;
  action: ReactNode;
  onReverse: (row: Row) => void;
  empty: ReactElement;
}) {
  const { t, tMessage } = useLocale();
  const [page, setPage] = useState(1);
  // OD-02: a company has one currency, so the statement is always in it.
  const currency = useCompanyCurrency() ?? "";
  const { result, retry } = useOperations(scope, {
    resource: "statement",
    id,
    query: { page: String(page), pageSize: "25", ...(currency ? { currency } : {}) },
  });
  return (
    <Panel title="Statement" action={action}>
      <p className="mb-4 text-sm text-muted-foreground">
        {t("Financial entries are permanent. Corrections use a recorded reversal.")}
      </p>
      <ReadState result={result} retry={retry}>
        {(data) =>
          data.kind !== "page" ? null : data.data.items.length === 0 ? (
            <EmptyState title={t("merchantDetail.financeEmpty")} hint={t("merchantDetail.financeEmptyHint")} action={empty} />
          ) : (
            <>
              <DataTable
                items={data.data.items}
                columns={[
                  { label: "Recorded at", render: (row) => <DateTime value={row.createdAt} timeZone={BUSINESS_TIME_ZONE} /> },
                  { label: "Entry", render: (row) => <StateLabel value={valueText(row, "kind")} /> },
                  {
                    label: "Reason",
                    render: (row) =>
                      ["DELIVERY_FEE", "RETURN_FEE"].includes(valueText(row, "reason")) ? (
                        <StateLabel value={valueText(row, "reason")} />
                      ) : (
                        tMessage(valueText(row, "reason"))
                      ),
                  },
                  { label: "Amount", render: (row) => <Money compact row={row} field="amount" currency={currency} /> },
                ]}
                actions={(row) =>
                  canAdjust &&
                  row.kind === "ADJUSTMENT" &&
                  !row.allocationSettlementId && (
                    <Button size="sm" variant="outline" onClick={() => onReverse(row)}>
                      {t("Reverse adjustment")}
                    </Button>
                  )
                }
              />
              <Pager data={data.data} onPage={setPage} />
            </>
          )
        }
      </ReadState>
    </Panel>
  );
}

function AdjustmentDialog({
  id,
  scope,
  row,
  onClose,
  onSaved,
}: {
  id: string;
  scope: Scope;
  row?: Row;
  onClose: () => void;
  onSaved: () => void;
}) {
  const currency = useCompanyCurrency() ?? "";
  const reason: Field = { name: "reason", label: "Reason", required: true, type: "textarea", span: true };
  const fields: Field[] = row
    ? [reason]
    : [
        {
          name: "currency",
          label: "Currency",
          required: true,
          value: currency,
          options: [{ value: currency, label: currency, literal: true }],
        },
        { name: "amount", label: "Adjustment amount", required: true, type: "money", signed: true },
        reason,
      ];
  return (
    <OperationDialog
      title={row ? "Reverse adjustment" : "Record adjustment"}
      scope={scope}
      financial
      operation={{
        resource: "adjustments",
        action: row ? "reversal" : "create",
        id: row?.id,
        input: { merchantId: id },
      }}
      fields={fields}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}

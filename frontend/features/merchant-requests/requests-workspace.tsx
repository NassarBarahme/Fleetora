"use client";
import { EmptyState } from "@/components/ui/empty-state";
import { Select } from "@/components/ui/select";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { unstable_rethrow, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { PageHeader } from "@/components/ui/page-header";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { useProtectedSession } from "@/features/auth/session/session-context";
import { ErrorState } from "@/features/operations/components/operations-ui";
import { useLocale } from "@/lib/i18n";
import { withSessionLock } from "@/lib/auth/session-lock";
import { useScopedRead } from "@/lib/api/use-scoped-read";
import { BUSINESS_TIME_ZONE, formatDateTime, formatRelativeAge } from "@/lib/date-time";
import { formatTrackingNumber } from "@/lib/tracking-number";
import { requestsAction } from "./requests.action";
import type { RequestResult, RequestRow, Scope } from "./requests.types";
function useCopy() {
  const { locale } = useLocale();
  return (en: string, ar: string) => (locale === "ar" ? ar : en);
}
type Kind = "changes" | "settlements";
/** URL value of each tab (`?tab=settlement`); the first allowed queue is the default. */
const TAB_PARAM: Record<Kind, string> = { changes: "changes", settlements: "settlement" };
const pill = "rounded-full bg-primary-soft px-2 text-xs font-medium tabular-nums text-foreground";
export function MerchantRequestsWorkspace() {
  const { user } = useProtectedSession();
  if (
    !user.company ||
    !user.orgId ||
    !["COMPANY_ADMIN", "ACCOUNTANT", "OPERATIONS"].includes(user.role)
  )
    return <ErrorState status="forbidden" />;
  // Parcel changes: Admin/Operations. Settlement requests: Admin/Accountant (finance).
  const kinds: Kind[] = [
    ...(["COMPANY_ADMIN", "OPERATIONS"].includes(user.role) ? (["changes"] as const) : []),
    ...(user.role !== "OPERATIONS" ? (["settlements"] as const) : []),
  ];
  return (
    <RequestsPage
      key={`${user.id}:${user.orgId}:${user.role}`}
      scope={{ userId: user.id, companyId: user.orgId }}
      kinds={kinds}
    />
  );
}
function useQueue(scope: Scope, kind: Kind, enabled: boolean, version: number) {
  const [page, setPage] = useState(1);
  const result = useScopedRead<RequestResult | null>(
    JSON.stringify([scope, kind, page, version, enabled]),
    () =>
      enabled
        ? withSessionLock(() => requestsAction(scope, { kind, action: "list", page }))
        : Promise.resolve(null),
    () => ({ status: "unavailable" }),
  );
  return { result, page, setPage };
}
function RequestsPage({ scope, kinds }: { scope: Scope; kinds: Kind[] }) {
  const c = useCopy();
  const params = useSearchParams();
  const fromUrl = kinds.find((kind) => TAB_PARAM[kind] === params.get("tab"));
  const active = fromUrl ?? kinds[0];
  const [version, setVersion] = useState(0);
  const refresh = () => setVersion((v) => v + 1);
  // Both allowed queues load so each tab shows its pending total.
  const queues = {
    changes: useQueue(scope, "changes", kinds.includes("changes"), version),
    settlements: useQueue(scope, "settlements", kinds.includes("settlements"), version),
  };
  const choose = (kind: Kind) => {
    const url = new URL(window.location.href);
    url.searchParams.set("tab", TAB_PARAM[kind]);
    window.history.pushState(null, "", `${url.pathname}${url.search}`);
  };
  const activeResult = queues[active].result;
  // The empty state carries the only refresh when the open queue is empty.
  const emptyActive = activeResult?.status === "ready" && activeResult.total === 0;
  const label = (kind: Kind) =>
    kind === "changes" ? c("Edit & cancel", "التعديل والإلغاء") : c("Settlement", "التسوية");
  const queue = (kind: Kind) => (
    <RequestQueue scope={scope} kind={kind} {...queues[kind]} refresh={refresh} />
  );
  return (
    <div className="mx-auto w-full min-w-0 max-w-5xl">
      <PageHeader
        title={c("Merchant requests", "طلبات التجار")}
        hint={c("Requests from merchants that need a decision from your company.", "طلبات من التجار تحتاج قرارًا من شركتك.")}
      >
        {!emptyActive && <Button variant="outline" onClick={refresh}>{c("Refresh", "تحديث")}</Button>}
      </PageHeader>
      {kinds.length > 1 ? (
        <Tabs value={active} onValueChange={(value) => { if (value === "changes" || value === "settlements") choose(value); }}>
          <TabList aria-label={c("Merchant requests", "طلبات التجار")} className="mb-4 flex min-w-0 gap-1 border-b">
            {kinds.map((kind) => {
              const result = queues[kind].result;
              return (
                <Tab key={kind} value={kind}>
                  <span className="inline-flex items-center gap-2">
                    {label(kind)}
                    {result?.status === "ready" && <span className={pill}>{result.total.toLocaleString("en")}</span>}
                  </span>
                </Tab>
              );
            })}
          </TabList>
          {kinds.map((kind) => (
            <TabPanel key={kind} value={kind}>{queue(kind)}</TabPanel>
          ))}
        </Tabs>
      ) : (
        <section aria-label={label(active)}>{queue(active)}</section>
      )}
    </div>
  );
}
function RequestQueue({
  scope,
  kind,
  result,
  page,
  setPage,
  refresh,
}: {
  scope: Scope;
  kind: Kind;
  result: RequestResult | null;
  page: number;
  setPage: (page: number) => void;
  refresh: () => void;
}) {
  const c = useCopy(),
    { locale } = useLocale(),
    [selected, setSelected] = useState<string | null>(null),
    [pending, setPending] = useState(false),
    [feedback, setFeedback] = useState<RequestResult | null>(null),
    [now] = useState(() => Date.now()),
    lock = useRef(false);
  async function reviewed(id: string) {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    try {
      const response = await withSessionLock(() =>
        requestsAction(scope, { kind: "settlements", action: "review", id }),
      );
      setFeedback(response);
      if (response.status === "saved") refresh();
    } catch (error) {
      unstable_rethrow(error);
      setFeedback({ status: "uncertain" });
    } finally {
      lock.current = false;
      setPending(false);
    }
  }
  const title = (row: RequestRow) =>
    row.kind === "AMEND"
      ? c("Edit parcel", "تعديل طرد")
      : row.kind === "CANCEL"
        ? c("Cancel parcel (return to merchant)", "إلغاء طرد (إرجاعه للتاجر)")
        : c("Settlement request", "طلب تسوية");
  return (
    <div className="space-y-4">
      <p className="text-sm leading-6 text-muted-foreground">
        {kind === "changes" ? (
          c(
            "Merchants ask to edit or cancel a parcel. Check the price change before you approve.",
            "يطلب التجار تعديل طرد أو إلغاءه. راجع تغيّر السعر قبل الموافقة.",
          )
        ) : (
          <>
            {c(
              "Marking a request as reviewed does not pay the merchant. Create, approve and pay the settlement in ",
              "تسجيل مراجعة الطلب لا يدفع للتاجر. أنشئ التسوية واعتمدها وادفعها من صفحة ",
            )}
            <Link href="/app/settlements" className="font-medium text-brand-navy-hover underline">
              {c("Settlements", "التسويات")}
            </Link>
            {c(".", ".")}
          </>
        )}
      </p>
      {feedback?.status === "saved" && (
        <p role="status" className="rounded-md border border-success-border bg-success-subtle p-3 text-sm">
          {c("Marked as reviewed. No money was paid.", "تم تسجيل المراجعة. لم يُدفع أي مبلغ.")}
        </p>
      )}
      {feedback && feedback.status !== "saved" && feedback.status !== "ready" && feedback.status !== "preview" && (
        <ErrorState status={feedback.status} refusal={feedback.refusal} />
      )}
      {!result && <LoadingState>{c("Loading requests…", "تحميل الطلبات…")}</LoadingState>}
      {result && result.status !== "ready" && result.status !== "preview" && result.status !== "saved" && (
        <ErrorState status={result.status} retry={refresh} />
      )}
      {result?.status === "ready" && result.items.length === 0 && (
        page > 1 ? (
          <EmptyState
            title={c("No requests on this page.", "لا توجد طلبات في هذه الصفحة.")}
            hint={c("Go back to the first page.", "ارجع إلى الصفحة الأولى.")}
            action={<Button variant="outline" onClick={() => setPage(1)}>{c("First page", "الصفحة الأولى")}</Button>}
          />
        ) : (
          <EmptyState
            title={c("No requests waiting for review.", "لا توجد طلبات بانتظار المراجعة.")}
            hint={c("New merchant requests appear here.", "تظهر طلبات التجار الجديدة هنا.")}
            action={<Button variant="outline" onClick={refresh}>{c("Refresh", "تحديث")}</Button>}
          />
        )
      )}
      {result?.status === "ready" && result.items.length > 0 && (
        <ul className="space-y-3">
          {result.items.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-4 rounded-lg border bg-surface p-4">
              <div className="min-w-0 space-y-1">
                <p className="font-medium">{title(row)}</p>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  <Link className="font-medium text-brand-navy-hover underline" href={`/app/merchants/${row.merchantId}`}>
                    {row.merchantName ?? c("Merchant details", "تفاصيل التاجر")}
                  </Link>
                  {row.shipmentId && (
                    <Link className="text-brand-navy-hover underline" href={`/app/parcels/${row.shipmentId}`}>
                      {row.trackingNumber ? (
                        <bdi dir="ltr" className="tabular-nums">{formatTrackingNumber(row.trackingNumber)}</bdi>
                      ) : (
                        c("Parcel details", "تفاصيل الطرد")
                      )}
                    </Link>
                  )}
                  <time dateTime={row.createdAt} title={formatDateTime(row.createdAt, locale, BUSINESS_TIME_ZONE)} className="text-muted-foreground">
                    {formatRelativeAge(row.createdAt, now, locale)}
                  </time>
                </div>
                {row.reason && <p className="max-w-xl break-words text-sm">{row.reason}</p>}
              </div>
              {kind === "changes" ? (
                <Button variant="outline" onClick={() => setSelected(row.id)}>
                  {c("Review financial impact", "مراجعة الأثر المالي")}
                </Button>
              ) : (
                <Button variant="outline" disabled={pending} onClick={() => { void reviewed(row.id); }}>
                  {c("Mark reviewed", "تسجيل المراجعة")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {result?.status === "ready" && (page > 1 || result.hasNext) && (
        <nav aria-label={c("Request pagination", "صفحات الطلبات")} className="flex items-center justify-between gap-3 rounded-lg border bg-surface px-4 py-3">
          <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
            {c("Previous", "السابق")}
          </Button>
          <span className="text-xs tabular-nums text-muted-foreground">{c("Page", "صفحة")} {page}</span>
          <Button variant="outline" disabled={!result.hasNext} onClick={() => setPage(page + 1)}>
            {c("Next", "التالي")}
          </Button>
        </nav>
      )}
      {selected && (
        <ReviewDialog
          scope={scope}
          id={selected}
          close={() => {
            setSelected(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}
function ReviewDialog({
  scope,
  id,
  close,
}: {
  scope: Scope;
  id: string;
  close(): void;
}) {
  const c = useCopy(),
    ref = useRef<HTMLDialogElement>(null),
    lock = useRef(false),
    [pending, setPending] = useState(false),
    [feedback, setFeedback] = useState<RequestResult | null>(null),
    [version, setVersion] = useState(0);
  const result = useScopedRead<RequestResult>(
    JSON.stringify([scope, id, version]),
    () =>
      withSessionLock(() =>
        requestsAction(scope, { kind: "changes", action: "preview", id }),
      ),
    () => ({ status: "unavailable" }),
  );
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || result?.status !== "preview") return;
    const form = new FormData(event.currentTarget),
      action = form.get("decision");
    if (action !== "APPROVE" && action !== "REJECT") return;
    lock.current = true;
    setPending(true);
    try {
      const response = await withSessionLock(() =>
        requestsAction(scope, {
          kind: "changes",
          action: "review",
          id,
          input: {
            action,
            parcelRevision: result.preview.parcelRevision,
            pricingVersion: result.preview.pricingVersion ?? undefined,
            reason: String(form.get("reason") ?? "").trim(),
          },
        }),
      );
      setFeedback(response);
      if (response.status === "saved") close();
    } catch (error) {
      unstable_rethrow(error);
      setFeedback({ status: "uncertain" });
    } finally {
      lock.current = false;
      setPending(false);
    }
  }
  return (
    <dialog
      ref={ref}
      aria-labelledby="request-review-title"
      onCancel={(event) => {
        if (pending) event.preventDefault();
        else close();
      }}
      className="m-auto max-h-[92dvh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-xl border bg-surface p-5 text-foreground shadow-lg backdrop:bg-sidebar-navy/50"
    >
      <div className="mb-5 flex justify-between gap-3">
        <h2 id="request-review-title" className="text-xl font-semibold">
          {c("Review merchant request", "مراجعة طلب التاجر")}
        </h2>
        <Button variant="outline" disabled={pending} onClick={close}>
          {c("Close", "إغلاق")}
        </Button>
      </div>
      {!result && (
        <p role="status">
          {c("Loading current pricing…", "تحميل التسعير الحالي…")}
        </p>
      )}
      {result &&
        result.status !== "preview" &&
        result.status !== "ready" &&
        result.status !== "saved" && (
          <ErrorState
            status={result.status}
            retry={() => setVersion((v) => v + 1)}
          />
        )}
      {result?.status === "preview" && (
        <>
          <p className="mb-4 text-sm">{result.preview.request.reason}</p>
          <dl className="space-y-3 rounded-lg border p-4 text-sm">
            <dt className="font-medium">
              {c("Current address", "العنوان الحالي")}
            </dt>
            <dd>{result.preview.oldDestination}</dd>
            {result.preview.proposedDestination && (
              <>
                <dt className="font-medium">
                  {c("Proposed address", "العنوان المقترح")}
                </dt>
                <dd>{result.preview.proposedDestination}</dd>
              </>
            )}
            <dt className="font-medium">
              {c("Previous contractual fee", "الرسوم التعاقدية السابقة")}
            </dt>
            <dd>
              <bdi>
                {result.preview.previousFee} {result.preview.currency}
              </bdi>
            </dd>
            <dt className="font-medium">
              {c("Proposed contractual fee", "الرسوم التعاقدية المقترحة")}
            </dt>
            <dd>
              <bdi>
                {result.preview.proposedFee ?? "—"} {result.preview.currency}
              </bdi>
            </dd>
            <dt className="font-medium">
              {c("Final customer payment", "المبلغ النهائي على العميل")}
            </dt>
            <dd>
              <bdi>
                {result.preview.finalCustomerAmount ?? "—"}{" "}
                {result.preview.currency}
              </bdi>
            </dd>
          </dl>
          {result.preview.request.kind === "CANCEL" && (
            <p className="my-4 text-sm">
              {c(
                "Approval starts the documented return workflow. Physical custody and return fees remain governed by normal handoff confirmations.",
                "تبدأ الموافقة مسار المرتجع الموثق. تظل العهدة ورسوم المرتجع مرتبطة بتأكيدات التسليم الفعلية.",
              )}
            </p>
          )}
          {feedback &&
            feedback.status !== "saved" &&
            feedback.status !== "ready" &&
            feedback.status !== "preview" && (
              <ErrorState status={feedback.status} refusal={feedback.refusal} />
            )}
          {!result.preview.canApprove && (
            <p role="status" className="mt-4 text-sm">
              {c(
                "This request cannot currently be approved. Refresh the data or reject it with an explanation.",
                "لا يمكن الموافقة على الطلب حاليًا. حدّث البيانات أو ارفضه مع توضيح السبب.",
              )}
            </p>
          )}
          {result.preview.request.kind === "CANCEL" && (
            <p className="mt-4 text-sm">
              {c(
                "Contractual return fee, charged only after confirmed merchant handoff: ",
                "رسوم المرتجع التعاقدية، تُقيّد بعد تأكيد إعادته للتاجر فقط: ",
              )}
              <bdi>
                {result.preview.returnFee} {result.preview.currency}
              </bdi>
            </p>
          )}
          <form noValidate onSubmit={submit} className="mt-5 space-y-4">
            <div>
              <Label htmlFor="review-decision">
                {c("Explicit decision", "القرار الصريح")}
              </Label>
              <Select
                id="review-decision"
                name="decision"
                required
                disabled={pending}
                defaultValue=""
                className="min-h-10 w-full rounded-md border bg-surface px-3"
              >
                <option value="">{c("Select decision", "اختر القرار")}</option>
                <option value="APPROVE" disabled={!result.preview.canApprove}>
                  {c(
                    "Approve reviewed changes",
                    "الموافقة على التغييرات المراجعة",
                  )}
                </option>
                <option value="REJECT">
                  {c("Reject request", "رفض الطلب")}
                </option>
              </Select>
            </div>
            <div>
              <Label htmlFor="review-reason">
                {c("Review reason", "سبب القرار")}
              </Label>
              <Input
                id="review-reason"
                name="reason"
                required
                minLength={3}
                maxLength={500}
                disabled={pending}
              />
            </div>
            <Button type="submit" disabled={pending}>
              {pending
                ? c("Saving…", "جارٍ الحفظ…")
                : c("Record decision", "تسجيل القرار")}
            </Button>
          </form>
        </>
      )}
    </dialog>
  );
}

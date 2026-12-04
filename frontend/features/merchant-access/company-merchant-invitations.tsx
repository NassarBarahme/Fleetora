"use client";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatDateTime } from "@/lib/date-time";
import {
  useCallback,
  useEffect,
  useId,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import { unstable_rethrow } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale } from "@/lib/i18n";
import type { CompanyRefusal } from "@/lib/api/company-refusal";
import { refusalMessage } from "@/lib/company-refusal-copy";
import { withSessionLock } from "@/lib/auth/session-lock";
import { merchantInvitationsAction } from "./merchant-invitations.action";
import type {
  Invitation,
  InvitationFailure,
  InvitationOperation,
  InvitationResult,
  InvitationScope,
} from "./merchant-invitations.types";

const words = {
  en: {
    title: "Merchant app access",
    intro:
      "Invite the business owner to activate their merchant account. The owner can then add employees from the merchant app.",
    email: "Owner email",
    issue: "Create owner invitation",
    working: "Working…",
    manual: "Share this invitation securely",
    warning:
      "Email not sent. Copy the link instead and deliver it directly to the invited owner through a trusted channel. Anyone with it can activate a new account for the invited email.",
    emailed:
      "Invitation emailed. If it doesn't arrive, copy this link or token and share it directly through a trusted channel.",
    once: "The link and token appear only here. Copy them before dismissing this panel.",
    link: "Activation link",
    token: "Activation token",
    copyLink: "Copy link",
    copyToken: "Copy token",
    whatsapp: "Send via WhatsApp",
    whatsappText:
      "مرحبًا، فعّل حساب التاجر على Fleetora عبر الرابط.\nHello, activate your Fleetora merchant account with this link:\n",
    copied: "Copied",
    copyFailed: "Copy failed. Select the field and copy it manually.",
    dismiss: "Dismiss invitation secret",
    current: "Current invitation",
    history: "Previous invitations",
    pending: "Pending",
    accepted: "Accepted",
    expired: "Expired",
    revoked: "Revoked",
    owner: "Owner",
    employee: "Employee",
    expires: "Expires",
    resend: "Resend invitation",
    revoke: "Revoke",
    ownerAccepted: "The owner accepted the invitation and manages employees from the merchant app.",
    paused: "Resume the merchant to invite its owner.",
    loading: "Loading invitations…",
    revokedSuccess: "Invitation revoked.",
    loadingFailed: "Invitations could not be loaded. Use Refresh to try again.",
    changed:
      "Your company session changed. Refresh the page before continuing.",
    forbidden:
      "Only an authorized company administrator can manage these invitations.",
    invalid: "Check the email address and try again.",
    notFound: "The merchant or invitation is no longer available.",
    conflict:
      "The merchant already has an owner, or this invitation changed. Refresh the page.",
    uncertain:
      "The result could not be confirmed. Refresh the page before creating another invitation.",
  },
  ar: {
    title: "الوصول إلى تطبيق التاجر",
    intro:
      "ادعُ مالك النشاط لتفعيل حساب التاجر. يستطيع المالك بعدها إضافة الموظفين من تطبيق التاجر.",
    email: "البريد الإلكتروني للمالك",
    issue: "إنشاء دعوة المالك",
    working: "جارٍ التنفيذ…",
    manual: "شارك هذه الدعوة بأمان",
    warning:
      "لم يُرسل البريد الإلكتروني. انسخ الرابط بدلاً من ذلك وسلّمه مباشرة إلى المالك المدعو عبر قناة موثوقة. من يملك الرابط يستطيع تفعيل حساب جديد للبريد المدعو.",
    emailed:
      "أُرسلت الدعوة بالبريد الإلكتروني. إذا لم تصل، انسخ الرابط أو الرمز وشاركه مباشرة عبر قناة موثوقة.",
    once: "يظهر الرابط والرمز هنا فقط. انسخهما قبل إخفاء هذه اللوحة.",
    link: "رابط التفعيل",
    token: "رمز التفعيل",
    copyLink: "نسخ الرابط",
    copyToken: "نسخ الرمز",
    whatsapp: "إرسال عبر واتساب",
    whatsappText:
      "مرحبًا، فعّل حساب التاجر على Fleetora عبر الرابط.\nHello, activate your Fleetora merchant account with this link:\n",
    copied: "تم النسخ",
    copyFailed: "تعذر النسخ. حدد النص وانسخه يدوياً.",
    dismiss: "إخفاء رابط ورمز الدعوة",
    current: "الدعوة الحالية",
    history: "الدعوات السابقة",
    pending: "قيد الانتظار",
    accepted: "مقبولة",
    expired: "منتهية",
    revoked: "ملغاة",
    owner: "مالك",
    employee: "موظف",
    expires: "تنتهي",
    resend: "إعادة إرسال الدعوة",
    revoke: "إلغاء الدعوة",
    ownerAccepted: "قبل المالك الدعوة ويدير الموظفين من تطبيق التاجر.",
    paused: "استأنف التاجر لتتمكن من دعوة مالكه.",
    loading: "جارٍ تحميل الدعوات…",
    revokedSuccess: "تم إلغاء الدعوة.",
    loadingFailed: "تعذر تحميل الدعوات. استخدم زر التحديث للمحاولة مجدداً.",
    changed: "تغيرت جلسة الشركة. حدّث الصفحة قبل المتابعة.",
    forbidden: "إدارة هذه الدعوات متاحة فقط لمسؤول الشركة المخوّل.",
    invalid: "تحقق من البريد الإلكتروني وحاول مجدداً.",
    notFound: "التاجر أو الدعوة لم تعد متاحة.",
    conflict: "يوجد مالك للتاجر بالفعل أو تغيرت الدعوة. حدّث الصفحة.",
    uncertain: "تعذر تأكيد النتيجة. حدّث الصفحة قبل إنشاء دعوة أخرى.",
  },
};
type Copy = (typeof words)["en"];

export type IssuedInvitation = {
  invitation: Invitation;
  token: string;
  activationUrl: string;
  emailed: boolean;
};
type Feedback = "copied" | "copyFailed" | "revokedSuccess";

/**
 * Company Admin invitation state for one merchant. The page owns it so its single
 * Refresh and its header "Resend invitation" act on the same data.
 */
export function useMerchantInvitations({
  scope,
  merchantId,
  version,
  enabled,
  onChanged,
}: {
  scope: InvitationScope;
  merchantId: string;
  version: number;
  /** Only Company Admins may read invitations (OD-14); others never request them. */
  enabled: boolean;
  onChanged: () => void;
}) {
  const { userId, companyId } = scope;
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{ key: string; result: InvitationResult }>();
  const [issued, setIssued] = useState<IssuedInvitation>();
  const [failure, setFailure] = useState<InvitationFailure>();
  const [refusal, setRefusal] = useState<CompanyRefusal>();
  const [feedback, setFeedback] = useState<Feedback>();
  const [busy, startTransition] = useTransition();
  const [, startReadTransition] = useTransition();
  const key = `${version}:${attempt}`;
  const result = response?.key === key ? response.result : undefined;
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    startReadTransition(async () => {
      try {
        const result = await withSessionLock(() =>
          merchantInvitationsAction({ userId, companyId }, merchantId, { action: "list" }),
        );
        if (active) setResponse({ key, result });
      } catch (error) {
        unstable_rethrow(error);
        if (active) setResponse({ key, result: { status: "unavailable" } });
      }
    });
    return () => {
      active = false;
    };
  }, [enabled, key, userId, companyId, merchantId]);

  const write = useCallback(
    (operation: Exclude<InvitationOperation, { action: "list" }>) => {
      if (busy) return;
      setFailure(undefined);
      setRefusal(undefined);
      setFeedback(undefined);
      startTransition(async () => {
        try {
          const result = await withSessionLock(() =>
            merchantInvitationsAction({ userId, companyId }, merchantId, operation),
          );
          if (result.status === "issued") setIssued(result);
          else if (result.status === "revoked") {
            if (operation.action === "revoke" && issued?.invitation.id === operation.id) setIssued(undefined);
            setFeedback("revokedSuccess");
          } else if (result.status !== "ready") {
            setFailure(result.status);
            setRefusal(result.refusal);
            return;
          }
          setAttempt((value) => value + 1);
          onChanged();
        } catch (error) {
          unstable_rethrow(error);
          setFailure("uncertain");
        }
      });
    },
    [busy, issued, merchantId, onChanged, userId, companyId],
  );
  return {
    result,
    issued,
    failure,
    refusal,
    feedback,
    busy,
    issue: (email: string) => write({ action: "issue", email }),
    revoke: (id: string) => write({ action: "revoke", id }),
    resend: (id: string) => write({ action: "resend", id }),
    setFeedback,
    dismiss: () => {
      setIssued(undefined);
      setFeedback(undefined);
    },
  };
}
export type MerchantInvitations = ReturnType<typeof useMerchantInvitations>;

function failureText(copy: Copy, status: InvitationFailure) {
  return status === "unavailable" || status === "unauthenticated"
    ? copy.loadingFailed
    : status === "not-found"
      ? copy.notFound
      : copy[status];
}

/**
 * OD-50: the Access & invitation tab. An open owner invitation shows its status,
 * expiry (OD-21) and only Resend/Revoke; the create form appears only when no owner
 * invitation is open and the owner hasn't accepted.
 */
export function MerchantAccessPanel({
  invitations,
  merchantActive,
  ownerAccepted,
  phone,
  focusForm,
}: {
  invitations: MerchantInvitations;
  merchantActive: boolean;
  ownerAccepted: boolean;
  phone: string;
  focusForm: boolean;
}) {
  const { locale, t } = useLocale();
  const copy = words[locale];
  const id = useId();
  const [email, setEmail] = useState("");
  const { result, issued, failure, refusal, feedback, busy } = invitations;
  const items = result?.status === "ready" ? result.items : [];
  const open = items.find((item) => item.role === "OWNER" && item.state === "PENDING");
  const previous = items.filter((item) => item !== open);
  const stateText = {
    PENDING: copy.pending,
    ACCEPTED: copy.accepted,
    EXPIRED: copy.expired,
    REVOKED: copy.revoked,
  };
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || issued || !email.trim()) return;
    invitations.issue(email);
  }
  return (
    <section
      id="app-access"
      className="space-y-5 rounded-lg border bg-surface p-5 sm:p-6"
      aria-labelledby={`${id}-title`}
    >
      <div>
        <h3 id={`${id}-title`} className="font-semibold">
          {copy.title}
        </h3>
        <p className="mt-2 text-sm text-muted-foreground">{copy.intro}</p>
      </div>
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {refusal ? refusalMessage(refusal, locale, t) : failureText(copy, failure)}
        </p>
      )}
      {feedback && (
        <p role="status" className="text-sm">
          {copy[feedback]}
        </p>
      )}
      {issued && (
        <InvitationSecret
          issued={issued}
          phone={phone}
          onCopied={invitations.setFeedback}
          onDismiss={invitations.dismiss}
        />
      )}
      {!result ? (
        <LoadingState>{copy.loading}</LoadingState>
      ) : result.status !== "ready" ? (
        <ErrorState title={failureText(copy, result.status === "issued" || result.status === "revoked" ? "uncertain" : result.status)} />
      ) : (
        <>
          {open ? (
            <div className="space-y-3 rounded-md border p-4">
              <h4 className="text-sm font-medium">{copy.current}</h4>
              <InvitationSummary invitation={open} copy={copy} stateText={stateText} />
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={busy} onClick={() => invitations.resend(open.id)}>
                  {busy ? copy.working : copy.resend}
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => invitations.revoke(open.id)}>
                  {busy ? copy.working : copy.revoke}
                </Button>
              </div>
            </div>
          ) : ownerAccepted ? (
            <p className="text-sm">{copy.ownerAccepted}</p>
          ) : !merchantActive ? (
            <p className="text-sm text-muted-foreground">{copy.paused}</p>
          ) : (
            <form noValidate onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="min-w-0 flex-1 space-y-2">
                <Label htmlFor={`${id}-email`}>{copy.email}</Label>
                <Input
                  id={`${id}-email`}
                  type="email"
                  dir="ltr"
                  autoComplete="email"
                  maxLength={254}
                  required
                  autoFocus={focusForm}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  disabled={busy || Boolean(issued)}
                />
              </div>
              <Button type="submit" disabled={busy || !email.trim() || Boolean(issued)}>
                {busy ? copy.working : copy.issue}
              </Button>
            </form>
          )}
          {previous.length > 0 && (
            <div className="border-t pt-4">
              <h4 className="text-sm font-medium">{copy.history}</h4>
              <ul className="mt-2 divide-y">
                {previous.map((invitation) => (
                  <li key={invitation.id} className="py-3">
                    <InvitationSummary invitation={invitation} copy={copy} stateText={stateText} />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function InvitationSummary({
  invitation,
  copy,
  stateText,
}: {
  invitation: Invitation;
  copy: Copy;
  stateText: Record<Invitation["state"], string>;
}) {
  const { locale } = useLocale();
  return (
    <div className="min-w-0 space-y-1">
      <p className="break-all text-sm font-medium">
        <bdi dir="ltr">{invitation.email}</bdi>
      </p>
      <p className="text-sm text-muted-foreground">
        {invitation.role === "OWNER" ? copy.owner : copy.employee} ·{" "}
        <StatusBadge value={invitation.state}>{stateText[invitation.state]}</StatusBadge>
      </p>
      <p className="text-xs text-muted-foreground">
        {copy.expires}:{" "}
        <time dir="ltr" dateTime={invitation.expiresAt}>
          {formatDateTime(invitation.expiresAt, locale)}
        </time>
      </p>
    </div>
  );
}

/** wa.me needs the E.164 digits without "+"; other values get no share link. */
function whatsappNumber(phone: string | undefined) {
  return phone && /^\+[1-9][0-9]{7,14}$/.test(phone) ? phone.slice(1) : null;
}

/** The one-time activation link and token shown right after an owner invitation is issued or resent. */
export function InvitationSecret({
  issued,
  phone,
  onCopied,
  onDismiss,
}: {
  issued: IssuedInvitation;
  phone?: string;
  onCopied: (result: "copied" | "copyFailed") => void;
  onDismiss: () => void;
}) {
  const { locale } = useLocale();
  const copy = words[locale];
  const id = useId();
  const whatsapp = whatsappNumber(phone);
  async function copySecret(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      onCopied("copied");
    } catch {
      onCopied("copyFailed");
    }
  }
  return (
    <div className="space-y-3 rounded-md border border-warning/30 bg-warning-subtle p-4">
      <h4 className="font-medium">{copy.manual}</h4>
      <p className="break-all text-sm" dir="ltr">
        {issued.invitation.email}
      </p>
      <p role="status" className="text-sm">{issued.emailed ? copy.emailed : copy.warning}</p>
      <p className="text-sm">{copy.once}</p>
      <Label htmlFor={`${id}-link`}>{copy.link}</Label>
      <Input id={`${id}-link`} value={issued.activationUrl} readOnly dir="ltr" />
      <Label htmlFor={`${id}-token`}>{copy.token}</Label>
      <Input id={`${id}-token`} value={issued.token} readOnly dir="ltr" />
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => void copySecret(issued.activationUrl)}>
          {copy.copyLink}
        </Button>
        <Button variant="outline" onClick={() => void copySecret(issued.token)}>
          {copy.copyToken}
        </Button>
        {whatsapp && (
          <Button asChild variant="outline">
            <a
              href={`https://wa.me/${whatsapp}?text=${encodeURIComponent(copy.whatsappText + issued.activationUrl)}`}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
            >
              {copy.whatsapp}
            </a>
          </Button>
        )}
        <Button variant="ghost" onClick={onDismiss}>
          {copy.dismiss}
        </Button>
      </div>
    </div>
  );
}

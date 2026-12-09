"use client";
import { useRef, useState } from "react";
import { ImageIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { CompanyLogo } from "@/components/shared/company-logo";
import { useLocale } from "@/lib/i18n";
import { useProtectedSession } from "@/features/auth/session/session-context";
import { useCompanyLogoVersion } from "@/features/companies/company-logo-store";
import type { Company } from "@/features/companies/company-contract";
import { SettingsCard } from "./settings-card";
import { LogoCropDialog, type PickedLogo } from "./logo-crop-dialog";
import { LOGO_ACCEPT, checkLogoDimensions, checkLogoFile, logoProblemMessage, type LogoProblem } from "./logo-file";
import { removeCompanyLogo, uploadCompanyLogo } from "./logo-client";

type Notice = { kind: "success" | "error"; text: string };

function loadPicture(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("unreadable"));
    image.src = url;
  });
}

/** OD-214/OD-215/OD-216: the company logo. Everything chosen here is checked again by the server. */
export function BrandingSection({ company, readOnly }: { company: Company; readOnly: boolean }) {
  const { locale } = useLocale(), c = (en: string, ar: string) => (locale === "ar" ? ar : en);
  const { user } = useProtectedSession();
  const version = useCompanyLogoVersion(user.company);
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<PickedLogo | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const fail = (problem: LogoProblem) => setNotice({ kind: "error", text: logoProblemMessage(problem, locale) });

  async function choose(file: File | undefined) {
    setNotice(null);
    if (!file) return;
    const problem = file.type === "image/svg+xml" || /\.svg$/i.test(file.name) ? "svg" : checkLogoFile(file);
    if (problem) return fail(problem);
    const url = URL.createObjectURL(file);
    try {
      const image = await loadPicture(url);
      if (checkLogoDimensions(image.naturalWidth, image.naturalHeight)) throw new RangeError("dimensions");
      setPicked({ url, natural: { width: image.naturalWidth, height: image.naturalHeight } });
    } catch (error) {
      URL.revokeObjectURL(url);
      fail(error instanceof RangeError ? "dimensions" : "unreadable");
    }
  }
  function closeCrop() {
    if (picked) URL.revokeObjectURL(picked.url);
    setPicked(null);
  }
  async function upload(image: Blob): Promise<LogoProblem | null> {
    const result = await uploadCompanyLogo(user, image);
    if (!result.ok) return result.problem;
    closeCrop();
    setNotice({ kind: "success", text: c("Logo updated.", "تم تحديث الشعار.") });
    return null;
  }
  async function remove() {
    setRemoving(true);
    const result = await removeCompanyLogo(user);
    setRemoving(false);
    setConfirming(false);
    setNotice(result.ok ? { kind: "success", text: c("Logo removed.", "تمت إزالة الشعار.") } : { kind: "error", text: logoProblemMessage(result.problem, locale) });
  }

  return <SettingsCard id="branding" icon={ImageIcon} title={c("Branding", "الهوية")}
    hint={c("Your logo identifies the company in the header and on this page.", "يعرّف شعارك بالشركة في الترويسة وفي هذه الصفحة.")}>
    <div className="flex flex-wrap items-center gap-5">
      <CompanyLogo name={company.name} size={96} companyId={user.company?.id} version={version} />
      <div className="min-w-0 flex-1 space-y-3">
        <p className="max-w-md text-sm leading-6 text-muted-foreground">{version
          ? c("PNG, JPEG or WebP, up to 1 MB, 128 to 2048 pixels on each side. A new logo is cropped to a square.", "PNG أو JPEG أو WebP، حتى 1 ميغابايت، من 128 إلى 2048 بكسل لكل ضلع. يُقتصّ الشعار الجديد على شكل مربع.")
          : c("Until you add a logo, your company's initials are shown. Use a PNG, JPEG or WebP image up to 1 MB, 128 to 2048 pixels on each side; it is cropped to a square.", "إلى أن تضيف شعارًا تظهر الأحرف الأولى من اسم شركتك. استخدم صورة PNG أو JPEG أو WebP حتى 1 ميغابايت، من 128 إلى 2048 بكسل لكل ضلع؛ ويُقتصّ الشعار على شكل مربع.")}</p>
        <div className="flex flex-wrap gap-3">
          <Button type="button" variant="secondary" disabled={readOnly || removing} onClick={() => input.current?.click()}>{version ? c("Replace logo", "استبدال الشعار") : c("Upload logo", "رفع الشعار")}</Button>
          {version !== null && <Button type="button" variant="outline" disabled={readOnly || removing} onClick={() => setConfirming(true)}>{c("Remove logo", "إزالة الشعار")}</Button>}
        </div>
        {readOnly && <p className="text-sm leading-6 text-muted-foreground">{c("The company is read-only, so its logo cannot be changed.", "الشركة للقراءة فقط، لذلك لا يمكن تغيير شعارها.")}</p>}
      </div>
    </div>
    {notice && <p role={notice.kind === "error" ? "alert" : "status"}
      className={notice.kind === "error" ? "rounded-md border border-warning-border bg-warning-background p-3 text-sm leading-6 text-warning" : "rounded-md border border-success-border bg-success-background p-3 text-sm leading-6 text-success"}>{notice.text}</p>}
    <input ref={input} type="file" name="logo" accept={LOGO_ACCEPT} hidden disabled={readOnly}
      onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; void choose(file); }} />
    {picked && <LogoCropDialog picked={picked} onCancel={closeCrop} onSubmit={upload} />}
    <ConfirmDialog open={confirming} pending={removing} title={c("Remove the logo?", "إزالة الشعار؟")} confirmLabel={c("Remove logo", "إزالة الشعار")} cancelLabel={c("Cancel", "إلغاء")}
      onConfirm={() => void remove()} onClose={() => setConfirming(false)}>
      {c("Your company's initials will be shown instead. You can upload a new logo at any time.", "ستظهر الأحرف الأولى من اسم شركتك بدلًا منه. يمكنك رفع شعار جديد في أي وقت.")}
    </ConfirmDialog>
  </SettingsCard>;
}

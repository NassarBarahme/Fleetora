/** OD-215: what the browser checks before anything is sent. The server checks all of it again. */
export const LOGO_ACCEPT = "image/png,image/jpeg,image/webp";
export const LOGO_MAX_BYTES = 1_048_576;
export const LOGO_MIN_SIDE = 128;
export const LOGO_MAX_SIDE = 2048;
const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/webp"];

export type LogoProblem =
  | "type" | "size" | "empty" | "dimensions" | "unreadable"
  | "invalid" | "svg" | "tooLarge" | "limited" | "readOnly" | "forbidden" | "failed" | "removeFailed";

export function checkLogoFile(file: { type: string; size: number }): "type" | "empty" | "size" | null {
  if (!ALLOWED_TYPES.includes(file.type)) return "type";
  if (file.size === 0) return "empty";
  return file.size > LOGO_MAX_BYTES ? "size" : null;
}

export function checkLogoDimensions(width: number, height: number): "dimensions" | null {
  const fits = (side: number) => Number.isInteger(side) && side >= LOGO_MIN_SIDE && side <= LOGO_MAX_SIDE;
  return fits(width) && fits(height) ? null : "dimensions";
}

const MESSAGES: Record<LogoProblem, [string, string]> = {
  type: ["Choose a PNG, JPEG or WebP image.", "اختر صورة بصيغة PNG أو JPEG أو WebP."],
  svg: ["SVG logos aren't accepted. Choose a PNG, JPEG or WebP image.", "لا تُقبل شعارات SVG. اختر صورة بصيغة PNG أو JPEG أو WebP."],
  size: ["The image is larger than 1 MB. Choose a smaller file.", "حجم الصورة أكبر من 1 ميغابايت. اختر ملفًا أصغر."],
  tooLarge: ["The image is larger than 1 MB. Choose a smaller file.", "حجم الصورة أكبر من 1 ميغابايت. اختر ملفًا أصغر."],
  empty: ["That file is empty. Choose another image.", "هذا الملف فارغ. اختر صورة أخرى."],
  dimensions: ["The image must be between 128 and 2048 pixels on each side. Choose another image.", "يجب أن يكون كل ضلع من الصورة بين 128 و2048 بكسل. اختر صورة أخرى."],
  unreadable: ["We couldn't read that image. Choose another file.", "تعذّرت قراءة هذه الصورة. اختر ملفًا آخر."],
  invalid: ["The image couldn't be accepted. Choose a different file.", "تعذّر قبول هذه الصورة. اختر ملفًا مختلفًا."],
  limited: ["Too many logo changes. Wait a few minutes, then try again.", "تغييرات كثيرة للشعار. انتظر بضع دقائق ثم حاول مرة أخرى."],
  readOnly: ["The company is read-only, so its logo cannot be changed.", "الشركة في وضع القراءة فقط، لذلك لا يمكن تغيير شعارها."],
  forbidden: ["Only company administrators can change the logo.", "يمكن لمديري الشركة فقط تغيير الشعار."],
  failed: ["Couldn't save the logo. Check your connection, then try again.", "تعذّر حفظ الشعار. تحقّق من اتصالك ثم حاول مرة أخرى."],
  removeFailed: ["Couldn't remove the logo. Check your connection, then try again.", "تعذّرت إزالة الشعار. تحقّق من اتصالك ثم حاول مرة أخرى."],
};

export function logoProblemMessage(problem: LogoProblem, locale: "ar" | "en"): string {
  return MESSAGES[problem][locale === "ar" ? 1 : 0];
}

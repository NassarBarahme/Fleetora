/**
 * OD-40: one display format for phones. Palestinian/Israeli numbers (+970/+972) show in
 * national groups, e.g. "059 910 0202" (mobile) or "02 233 4455" (landline); any other
 * number keeps its international form. Display only: tel:/wa.me links keep E.164 and
 * OD-28 input normalization is unchanged. Render inside `bdi dir="ltr"`.
 */
export function formatPhoneDisplay(value: string | null | undefined): string {
  if (!value) return "—";
  const national = /^\+97[02](\d{8,9})$/.exec(value)?.[1];
  if (!national) return value;
  const local = `0${national}`;
  return local.length === 10
    ? `${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`
    : `${local.slice(0, 2)} ${local.slice(2, 5)} ${local.slice(5)}`;
}
export function phoneHref(value: string): string {
  return `tel:${value}`;
}

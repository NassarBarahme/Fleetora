type Copy = [string, string];

/** The platform's view of a company's latest administrator invitation (never the token or its hash). */
export const INVITATION_STATES = ["NONE", "PENDING", "EXPIRED", "REVOKED", "ACCEPTED"] as const;
export type InvitationState = (typeof INVITATION_STATES)[number];
export const isInvitationState = (value: unknown): value is InvitationState => INVITATION_STATES.some((state) => state === value);

/**
 * Resend: a pending, expired or revoked invitation of an active company whose administrator has not activated
 * (a revoked invitation must stay recoverable). Revoke: only a pending one. The API enforces both.
 */
export function adminInvitationActions(state: InvitationState, companyStatus: string, admin: { active: boolean; verified: boolean }) {
  const waiting = companyStatus === "ACTIVE" && !(admin.active && admin.verified);
  return { resend: waiting && (state === "PENDING" || state === "EXPIRED" || state === "REVOKED"), revoke: waiting && state === "PENDING" };
}

export const adminInvitationCopy = {
  state: {
    NONE: ["No invitation", "لا توجد دعوة"],
    PENDING: ["Invitation sent, waiting for activation", "أُرسلت الدعوة وبانتظار التفعيل"],
    EXPIRED: ["Invitation expired", "انتهت صلاحية الدعوة"],
    REVOKED: ["Invitation revoked", "أُلغيت الدعوة"],
    ACCEPTED: ["Activated", "مفعّل"],
  } satisfies Record<InvitationState, Copy>,
  resend: ["Resend invitation", "إعادة إرسال الدعوة"] as Copy,
  revoke: ["Revoke invitation", "إلغاء الدعوة"] as Copy,
  resent: ["A new invitation was sent by email. The previous link no longer works.", "أُرسلت دعوة جديدة بالبريد الإلكتروني. الرابط السابق لم يعد يعمل."] as Copy,
  failed: ["The new invitation could not be emailed. Try resending in a moment.", "تعذّر إرسال الدعوة الجديدة بالبريد. حاول إعادة الإرسال بعد قليل."] as Copy,
  revoked: ["The invitation was revoked. Its link no longer works.", "أُلغيت الدعوة. لم يعد رابطها يعمل."] as Copy,
  revokeTitle: ["Revoke the invitation?", "إلغاء الدعوة؟"] as Copy,
  revokeBody: ["The link already sent stops working. You can send a new invitation afterwards.", "يتوقف الرابط المرسل عن العمل. يمكنك إرسال دعوة جديدة بعد ذلك."] as Copy,
  expires: ["Expires", "تنتهي صلاحيتها"] as Copy,
};

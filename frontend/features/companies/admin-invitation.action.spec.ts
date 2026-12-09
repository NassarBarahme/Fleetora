import { expect, test } from "@playwright/test";
import { adminInvitationActions, adminInvitationCopy, INVITATION_STATES } from "./admin-invitation";
import { companyErrors } from "./company-copy";
import { isCompanyDetails } from "./company-contract";

const company = { id: "c1", name: "Co", phone: null, address: null, approvalStatus: "ACTIVE", suspended: false, status: "ACTIVE", rejectionReason: null, currency: "ILS", platformPlan: null, revision: 1 };
const details = (extra: Record<string, unknown> = {}) => ({ company, primaryAdminId: "u1", admins: [{ id: "u1", name: "A", email: "a@example.invalid", active: false, verified: false }], events: [], ...extra });
const waiting = { active: false, verified: false };

test.describe("company administrator invitation buttons", () => {
  test("resend shows for a pending, expired or revoked invitation; revoke only for a pending one", () => {
    expect(adminInvitationActions("PENDING", "ACTIVE", waiting)).toEqual({ resend: true, revoke: true });
    expect(adminInvitationActions("EXPIRED", "ACTIVE", waiting)).toEqual({ resend: true, revoke: false });
    expect(adminInvitationActions("REVOKED", "ACTIVE", waiting)).toEqual({ resend: true, revoke: false });
  });
  test("no buttons when the administrator is activated or the invitation was accepted", () => {
    expect(adminInvitationActions("ACCEPTED", "ACTIVE", waiting)).toEqual({ resend: false, revoke: false });
    expect(adminInvitationActions("PENDING", "ACTIVE", { active: true, verified: true })).toEqual({ resend: false, revoke: false });
    expect(adminInvitationActions("NONE", "ACTIVE", waiting)).toEqual({ resend: false, revoke: false });
  });
  test("no buttons for a company that is not active (the API refuses them)", () => {
    for (const status of ["PENDING", "REJECTED", "SUSPENDED"]) expect(adminInvitationActions("PENDING", status, waiting)).toEqual({ resend: false, revoke: false });
  });
  test("every state has English and Arabic copy, and so does the rate limit message", () => {
    for (const state of INVITATION_STATES) expect(adminInvitationCopy.state[state][0] && adminInvitationCopy.state[state][1]).toBeTruthy();
    expect(companyErrors["rate-limited"]?.[0] && companyErrors["rate-limited"]?.[1]).toBeTruthy();
    expect(adminInvitationCopy.resent[0] && adminInvitationCopy.revoked[1] && adminInvitationCopy.failed[0]).toBeTruthy();
  });
  test("the details contract accepts the invitation state and rejects anything else", () => {
    expect(isCompanyDetails(details({ adminInvitation: { state: "PENDING", expiresAt: "2026-12-11T10:00:00.000Z" } }))).toBe(true);
    expect(isCompanyDetails(details({ adminInvitation: { state: "EXPIRED", expiresAt: null } }))).toBe(true);
    expect(isCompanyDetails(details())).toBe(true);
    expect(isCompanyDetails(details({ adminInvitation: { state: "LOST", expiresAt: null } }))).toBe(false);
    expect(isCompanyDetails(details({ adminInvitation: { state: "PENDING", expiresAt: 5 } }))).toBe(false);
    expect(isCompanyDetails(details({ adminInvitation: { state: "PENDING", expiresAt: null, token: "secret" } }))).toBe(false);
  });
});

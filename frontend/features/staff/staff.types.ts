import type { CompanyRefusal } from "@/lib/api/company-refusal";
export type StaffRole =
  "COMPANY_ADMIN" | "ACCOUNTANT" | "OPERATIONS" | "WAREHOUSE";
export const staffRoles: readonly StaffRole[] = [
  "ACCOUNTANT",
  "COMPANY_ADMIN",
  "OPERATIONS",
  "WAREHOUSE",
];
export type StaffMember = {
  id: string;
  fullName: string;
  email: string | null;
  role: StaffRole;
  active: boolean;
};
export type StaffInvitationState =
  "PENDING" | "ACCEPTED" | "REVOKED" | "EXPIRED";
export type StaffInvitation = {
  id: string;
  email: string;
  role: StaffRole;
  state: StaffInvitationState;
  expiresAt: string;
};
export type StaffScope = { userId: string; companyId: string };
export type StaffReadResult =
  | { status: "ready"; members: StaffMember[]; invitations: StaffInvitation[] }
  | { status: "unauthenticated" | "forbidden" | "changed" | "unavailable" };
export type StaffWrite =
  | { action: "issue"; email: string; role: StaffRole }
  | { action: "revoke"; id: string }
  | { action: "setRole"; id: string; role: StaffRole }
  | { action: "setActive"; id: string; active: boolean };
export type StaffWriteFailure =
  | "unauthenticated"
  | "forbidden"
  | "changed"
  | "invalid"
  | "not-found"
  | "conflict"
  | "unavailable"
  | "uncertain";
export type StaffWriteResult =
  | {
      status: "issued";
      invitation: StaffInvitation;
      token: string;
      emailed: boolean;
    }
  | { status: "revoked" }
  | { status: "updated"; member: StaffMember }
  | {
      status: StaffWriteFailure;
      /** OD-90/OD-98: set on a 409 refused company-wide (plan limit or read-only). */
      refusal?: CompanyRefusal;
    };

export type AcceptInvitationField = "name" | "password" | "confirmPassword";
export type AcceptInvitationState =
  | { status: "idle" }
  | {
      status: "error";
      message?: "invalid" | "conflict" | "limited" | "unavailable";
      fieldErrors?: Partial<Record<AcceptInvitationField, string>>;
      name?: string;
      /** OD-90/OD-98: acceptance refused company-wide (plan limit or read-only). */
      refusal?: CompanyRefusal;
    }
  | { status: "accepted"; email: string };

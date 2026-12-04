import type { Scope } from "@/features/operations/operations-contract";

export type InvitationScope = Scope;
export type Invitation = {
  id: string;
  email: string;
  role: "OWNER" | "EMPLOYEE";
  state: "PENDING" | "ACCEPTED" | "EXPIRED" | "REVOKED";
  expiresAt: string;
};
export type InvitationOperation =
  | { action: "list" }
  | { action: "issue"; email: string }
  | { action: "revoke"; id: string }
  /** OD-50: replaces the open link with a new one for the same invitee. */
  | { action: "resend"; id: string };
export type InvitationFailure =
  | "unauthenticated"
  | "changed"
  | "forbidden"
  | "invalid"
  | "not-found"
  | "conflict"
  | "unavailable"
  | "uncertain";
export type InvitationResult =
  | { status: "ready"; items: Invitation[] }
  | {
      status: "issued";
      invitation: Invitation;
      token: string;
      activationUrl: string;
      emailed: boolean;
    }
  | { status: "revoked" }
  | {
      status: InvitationFailure;
      /** OD-90/OD-98: set on a 409 refused company-wide (plan limit or read-only). */
      refusal?: import("@/lib/api/company-refusal").CompanyRefusal;
    };

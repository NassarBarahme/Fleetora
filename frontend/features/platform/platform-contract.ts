export const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export type PlatformMe = {
  userId: string;
  name: string;
  email: string | null;
};
export function isPlatformMe(value: unknown): value is PlatformMe {
  return (
    record(value) &&
    typeof value.userId === "string" &&
    typeof value.name === "string" &&
    (typeof value.email === "string" || value.email === null)
  );
}
export type PlatformMember = {
  id: string;
  name: string;
  email: string | null;
  active: boolean;
};
export type PlatformInvitation = {
  id: string;
  email: string;
  state: string;
  expiresAt: string;
};
export type PlatformOverview = {
  members: PlatformMember[];
  invitations: PlatformInvitation[];
};
export function isPlatformOverview(value: unknown): value is PlatformOverview {
  return (
    record(value) &&
    Array.isArray(value.members) &&
    Array.isArray(value.invitations) &&
    value.members.every(
      (m) =>
        record(m) &&
        typeof m.id === "string" &&
        typeof m.name === "string" &&
        (typeof m.email === "string" || m.email === null) &&
        typeof m.active === "boolean",
    ) &&
    value.invitations.every(
      (i) =>
        record(i) &&
        typeof i.id === "string" &&
        typeof i.email === "string" &&
        typeof i.expiresAt === "string" &&
        ["PENDING", "EXPIRED", "ACCEPTED", "REVOKED"].includes(String(i.state)),
    )
  );
}
export type PlatformOperation =
  | { action: "me" | "staff" | "audit" }
  | { action: "invite"; email: string }
  | { action: "update"; id: string; active: boolean }
  | { action: "revoke"; id: string };

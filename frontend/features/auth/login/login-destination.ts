import { safeReturnPath, workspaceOf } from "@/lib/auth/return-to";

/** OD-61: return to the requested page only when it belongs to the app the account opens. */
export function loginDestination(destination: "/app" | "/platform", requested: unknown): string {
  const next = safeReturnPath(requested);
  return next && workspaceOf(next) === workspaceOf(destination) ? next : destination;
}

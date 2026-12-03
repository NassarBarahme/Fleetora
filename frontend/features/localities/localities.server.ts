import "server-only";
import { getBackendEndpoint, readBackendBody, requestBackend } from "@/lib/api/backend.server";
import { accessCookie, refreshCookie, clearSessionCookies, setSessionTokens } from "@/lib/auth/cookies.server";
import { resolveSession } from "@/lib/auth/session.server";
import { object } from "@/features/operations/operations-contract";
import { parseLocalityData, prepareLocalityOperation, type LocalityOperation, type LocalityResult, type Scope } from "./localities-contract";

type Jar = Parameters<typeof setSessionTokens>[0] & Parameters<typeof clearSessionCookies>[0] & {
  get(name: string): { value: string } | undefined;
};

/** OD-105 locality reference reads for the signed-in company user (read-only). */
export async function localitiesForSession(jar: Jar, scope: Scope, operation: LocalityOperation): Promise<LocalityResult> {
  const path = prepareLocalityOperation(operation);
  if (!path) return { status: "invalid" };
  const access = jar.get(accessCookie)?.value;
  const session = await resolveSession({ access, refresh: jar.get(refreshCookie)?.value });
  if (session.status === "unauthenticated") {
    clearSessionCookies(jar);
    return { status: "unauthenticated" };
  }
  if (session.status === "refresh-rejected") return { status: "changed" };
  if (session.tokens) setSessionTokens(jar, session.tokens);
  if (session.status !== "ready") return { status: "unavailable" };
  if (!session.user.company) return { status: "forbidden" };
  if (!scope || session.user.id !== scope.userId || session.user.orgId !== scope.companyId) return { status: "changed" };
  const bearer = session.tokens?.accessToken ?? access;
  const endpoint = getBackendEndpoint(path);
  if (!bearer || !endpoint) return { status: "unavailable" };
  try {
    const response = await requestBackend(endpoint, { method: "GET", bearer, expectedCompany: scope.companyId });
    if (response.status === 401) {
      clearSessionCookies(jar);
      return { status: "unauthenticated" };
    }
    if (response.status === 400) return { status: "invalid" };
    if (response.status === 403) return { status: "forbidden" };
    if (!response.ok) return { status: "unavailable" };
    const envelope = await readBackendBody(response);
    if (!object(envelope) || envelope.success !== true) return { status: "unavailable" };
    const data = parseLocalityData(operation, envelope.data);
    return data ? { status: "ready", data } : { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  }
}

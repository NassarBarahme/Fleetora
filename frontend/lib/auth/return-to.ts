/**
 * OD-61: where a user goes when their session ends, and where they may return
 * after signing in. Return paths are same-origin, same-app pages only.
 */
export type Workspace = "company" | "platform";

const maxReturnPathLength = 512;
const base = "http://fleetora.invalid";
const notReturnable = /^\/platform\/(?:login|activate)(?:\/|$)/;

/** A same-origin /app or /platform page path (with query), or null. */
export function safeReturnPath(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > maxReturnPathLength) return null;
  // Single leading slash; no backslashes, encoded slashes or control/space characters.
  if (!value.startsWith("/") || value.startsWith("//") || /[\\\s\u0000-\u001f\u007f]|%2f|%5c/i.test(value)) return null;
  let url: URL;
  try { url = new URL(value, base); } catch { return null; }
  if (url.origin !== base) return null;
  const { pathname } = url;
  const inApp = pathname === "/app" || pathname.startsWith("/app/");
  const inPlatform = pathname === "/platform" || pathname.startsWith("/platform/");
  if ((!inApp && !inPlatform) || notReturnable.test(pathname)) return null;
  return pathname + url.search;
}

export function workspaceOf(path: string): Workspace {
  return path === "/platform" || path.startsWith("/platform/") ? "platform" : "company";
}

export function loginPathFor(workspace: Workspace): "/login" | "/platform/login" {
  return workspace === "platform" ? "/platform/login" : "/login";
}

/** The app's own login page, with the session-ended notice and a same-app return path. */
export function signInPath(workspace: Workspace, { returnTo, ended = false }: { returnTo?: string | null; ended?: boolean }): string {
  const params = new URLSearchParams();
  if (ended) params.set("reason", "expired");
  const next = safeReturnPath(returnTo);
  if (next && workspaceOf(next) === workspace) params.set("next", next);
  const query = params.toString();
  return query ? `${loginPathFor(workspace)}?${query}` : loginPathFor(workspace);
}

/** Only the path of the referring page is used, so another origin cannot choose the destination. */
export function returnPathFromReferer(referer: string | null | undefined): string | null {
  if (!referer) return null;
  try {
    const url = new URL(referer);
    return safeReturnPath(url.pathname + url.search);
  } catch { return null; }
}

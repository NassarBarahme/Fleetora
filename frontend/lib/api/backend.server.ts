import "server-only";

export function getBackendEndpoint(path: string): URL | null {
  const baseUrl = process.env.FLEETORA_API_URL;
  if (!baseUrl) return null;
  return new URL(path, baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
}

export async function requestBackend(
  endpoint: URL,
  {
    method,
    body,
    form,
    headers: extraHeaders,
    bearer,
    timeoutMs = 15_000,
    expectedCompany,
    clientSource,
  }: {
    method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
    expectedCompany?: string;
    body?: unknown;
    /** A multipart body (the browser sets the boundary); never together with `body`. */
    form?: FormData;
    /** Extra request headers, for example a conditional GET. */
    headers?: Record<string, string>;
    bearer?: string;
    timeoutMs?: number;
    clientSource?: string;
  },
): Promise<Response> {
  const headers: Record<string, string> = { ...extraHeaders };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (expectedCompany !== undefined)
    headers["X-Fleetora-Company-Context"] = expectedCompany;
  if (bearer !== undefined) headers.Authorization = `Bearer ${bearer}`;
  if (clientSource !== undefined) headers["X-Fleetora-Client-Source"] = clientSource;
  return fetch(endpoint, {
    method,
    headers,
    ...(form ? { body: form } : body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
  });
}

export async function readBackendBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

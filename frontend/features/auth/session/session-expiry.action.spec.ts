import { createServer, type Server } from "node:http";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import { handleSession } from "./session.route";
import { returnPathFromReferer, safeReturnPath, signInPath, workspaceOf } from "@/lib/auth/return-to";
import { loginDestination } from "@/features/auth/login/login-destination";

// OD-61: session end goes to the app's own login, with a safe same-app return path.

test.describe("OD-61 safe return path", () => {
  for (const allowed of ["/app", "/app/team", "/app/parcels?status=DELIVERED&page=2", "/platform", "/platform/companies", "/platform/companies/10000000-0000-4000-8000-000000000001"]) {
    test(`accepts ${allowed}`, () => {
      expect(safeReturnPath(allowed)).toBe(allowed);
    });
  }
  for (const rejected of [
    undefined, null, 42, "", "app", "https://evil.example/app", "//evil.example/app", "/\\evil.example", "\\\\evil.example",
    "/app\\..\\login", "/%2F%2Fevil.example", "/app%2F..%2F..%2Flogin", "/app/%5c%5cevil", "javascript:alert(1)", " /app", "/app\n/x", "/app\t",
    "/login", "/login?next=/app", "/platform/login", "/platform/login?next=/platform", "/platform/activate", "/platform/activate#token=x",
    "/signup", "/", "/apple", "/platformx", "/api/read", "/app/../login", "/app/./../platform/login", `/app/${"a".repeat(600)}`,
  ]) {
    test(`rejects ${JSON.stringify(rejected)?.slice(0, 60)}`, () => {
      expect(safeReturnPath(rejected)).toBeNull();
    });
  }
  test("drops a fragment and keeps the query", () => {
    expect(safeReturnPath("/app/team?tab=invites#row-1")).toBe("/app/team?tab=invites");
  });
  test("names the workspace of a path", () => {
    expect(workspaceOf("/platform/companies")).toBe("platform");
    expect(workspaceOf("/platform")).toBe("platform");
    expect(workspaceOf("/app/team")).toBe("company");
  });
});

test.describe("OD-61 sign-in path", () => {
  test("company session end goes to /login with notice and return path", () => {
    expect(signInPath("company", { returnTo: "/app/team?tab=a", ended: true })).toBe("/login?reason=expired&next=%2Fapp%2Fteam%3Ftab%3Da");
  });
  test("platform session end goes to /platform/login", () => {
    expect(signInPath("platform", { returnTo: "/platform/companies", ended: true })).toBe("/platform/login?reason=expired&next=%2Fplatform%2Fcompanies");
  });
  test("never carries a return path into the other app", () => {
    expect(signInPath("company", { returnTo: "/platform/companies", ended: true })).toBe("/login?reason=expired");
    expect(signInPath("platform", { returnTo: "/app/team", ended: true })).toBe("/platform/login?reason=expired");
  });
  test("omits unsafe return paths and the notice when the session did not end", () => {
    expect(signInPath("company", { returnTo: "//evil.example", ended: false })).toBe("/login");
    expect(signInPath("company", { returnTo: "/app", ended: false })).toBe("/login?next=%2Fapp");
    expect(signInPath("platform", {})).toBe("/platform/login");
  });
  test("server actions return to the referring page of the same origin path only", () => {
    expect(returnPathFromReferer("http://localhost:3100/app/team?tab=a")).toBe("/app/team?tab=a");
    expect(returnPathFromReferer("https://evil.example/app/team")).toBe("/app/team");
    expect(returnPathFromReferer("http://localhost:3100/login")).toBeNull();
    expect(returnPathFromReferer("not a url")).toBeNull();
    expect(returnPathFromReferer(null)).toBeNull();
  });
});

test.describe("OD-61 login destination", () => {
  test("returns to a same-app page after sign-in", () => {
    expect(loginDestination("/app", "/app/team?tab=a")).toBe("/app/team?tab=a");
    expect(loginDestination("/platform", "/platform/companies")).toBe("/platform/companies");
  });
  test("ignores another app, unsafe values and login pages", () => {
    expect(loginDestination("/app", "/platform/companies")).toBe("/app");
    expect(loginDestination("/platform", "/app/team")).toBe("/platform");
    for (const next of ["https://evil.example", "//evil.example", "/login", "/platform/login", null, ""]) {
      expect(loginDestination("/app", next)).toBe("/app");
      expect(loginDestination("/platform", next)).toBe("/platform");
    }
  });
});

test("OD-61 every company server action redirects through the shared sign-in helper", () => {
  const root = path.join(process.cwd(), "features");
  const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter(file => file.endsWith(".action.ts"));
  // Only a bare /login is a session-end redirect; logout and /login?password=reset are not.
  const offenders = files.filter(file => /redirect\(\s*["']\/login["']\s*\)/.test(readFileSync(path.join(root, file), "utf8")));
  expect(offenders).toEqual([]);
  const users = files.filter(file => readFileSync(path.join(root, file), "utf8").includes("redirectToSignIn"));
  expect(users.length).toBe(13); // +onboarding.action.ts (OD-47)
});

test.describe("OD-61 session route marks an ended session", () => {
  let server: Server;
  const originalApi = process.env.FLEETORA_API_URL;
  test.beforeAll(async () => {
    server = createServer((request, response) => {
      response.writeHead(401, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ success: false, message: request.url === "/auth/refresh" ? "Access Denied: Session expired" : "Unauthorized" }));
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing isolated test address");
    process.env.FLEETORA_API_URL = `http://127.0.0.1:${address.port}/`;
  });
  test.afterAll(async () => {
    if (originalApi === undefined) delete process.env.FLEETORA_API_URL;
    else process.env.FLEETORA_API_URL = originalApi;
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });
  const call = (cookie?: string) => handleSession(new NextRequest("http://localhost:3100/api/auth/session", {
    method: "POST", headers: { origin: "http://localhost:3100", host: "localhost:3100", ...(cookie ? { cookie } : {}) },
  }));
  test("credentials that were rejected mean the session ended", async () => {
    const response = await call("fleetora_access=a; fleetora_refresh=r");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ message: "Please sign in again.", reason: "expired" });
  });
  test("no credentials means the visitor was never signed in", async () => {
    const response = await call();
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ message: "Please sign in again." });
  });
});

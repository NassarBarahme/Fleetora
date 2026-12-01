"use server";
import { redirectToSignIn } from "@/lib/auth/sign-in-redirect.server";
import { cookies } from "next/headers";
import { operationsForSession } from "./operations.server";
import type { Operation, Scope } from "./operations-contract";
export async function operationsAction(scope: Scope, operation: Operation) {
  const result = await operationsForSession(await cookies(), scope, operation);
  if (result.status === "unauthenticated") return redirectToSignIn();
  return result;
}

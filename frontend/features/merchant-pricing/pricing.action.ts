"use server";
import { redirectToSignIn } from "@/lib/auth/sign-in-redirect.server";
import { cookies } from "next/headers";
import { pricingForSession } from "./pricing.server";
import type { PricingOperation, Scope } from "./pricing-contract";
export async function pricingAction(scope: Scope, operation: PricingOperation) {
  const result = await pricingForSession(await cookies(), scope, operation);
  if (result.status === "unauthenticated") return redirectToSignIn();
  return result;
}
export async function operationalPricingAction(
  scope: Scope,
  operation: PricingOperation,
) {
  const result = await pricingForSession(
    await cookies(),
    scope,
    operation,
    true,
  );
  if (result.status === "unauthenticated") return redirectToSignIn();
  return result;
}

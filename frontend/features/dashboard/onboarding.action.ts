"use server";
import { cookies } from "next/headers";
import { redirectToSignIn } from "@/lib/auth/sign-in-redirect.server";
import { onboardingForSession } from "./onboarding.server";
import type { OnboardingOperation, OnboardingScope } from "./onboarding-contract";

export async function onboardingAction(scope: OnboardingScope, operation: OnboardingOperation) {
  const result = await onboardingForSession(await cookies(), scope, operation);
  if (result.status === "unauthenticated") return redirectToSignIn();
  return result;
}

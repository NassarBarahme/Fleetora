"use server";
import { redirectToSignIn } from "@/lib/auth/sign-in-redirect.server";
import { cookies } from "next/headers";
import { fleetForSession } from "./vehicles.server";
import type { FleetOperation, FleetScope } from "./vehicles.types";
export async function fleetAction(
  scope: FleetScope,
  operation: FleetOperation,
) {
  const result = await fleetForSession(await cookies(), scope, operation);
  if (result.status === "unauthenticated") return redirectToSignIn();
  return result;
}

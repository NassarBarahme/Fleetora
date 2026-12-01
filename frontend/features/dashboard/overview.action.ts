"use server";
import { redirectToSignIn } from "@/lib/auth/sign-in-redirect.server";

import { cookies } from "next/headers";
import { overviewForSession } from "./overview.server";
import type { OverviewScope } from "./overview-contract";

export async function overviewAction(scope: OverviewScope) {
  const result = await overviewForSession(await cookies(), scope);
  if (result.status === "unauthenticated") return redirectToSignIn();
  return result;
}

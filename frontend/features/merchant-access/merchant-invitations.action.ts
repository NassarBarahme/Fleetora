"use server";
import { redirectToSignIn } from "@/lib/auth/sign-in-redirect.server";
import { cookies } from "next/headers";
import { merchantInvitationsForSession } from "./merchant-invitations.server";
import type {
  InvitationOperation,
  InvitationScope,
} from "./merchant-invitations.types";

export async function merchantInvitationsAction(
  scope: InvitationScope,
  merchantId: string,
  operation: InvitationOperation,
) {
  const result = await merchantInvitationsForSession(
    await cookies(),
    scope,
    merchantId,
    operation,
  );
  if (result.status === "unauthenticated") return redirectToSignIn();
  return result;
}

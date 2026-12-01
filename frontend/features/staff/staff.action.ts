"use server";
import { redirectToSignIn } from "@/lib/auth/sign-in-redirect.server";
import { cookies } from "next/headers";
import { readStaffForSession, writeStaffForSession } from "./staff.server";
import type { StaffScope, StaffWrite } from "./staff.types";

export async function readStaffAction(expected: StaffScope) {
  const result = await readStaffForSession(await cookies(), expected);
  if (result.status === "unauthenticated") return redirectToSignIn();
  return result;
}

export async function writeStaffAction(
  expected: StaffScope,
  operation: StaffWrite,
) {
  const result = await writeStaffForSession(
    await cookies(),
    expected,
    operation,
  );
  if (result.status === "unauthenticated") return redirectToSignIn();
  return result;
}

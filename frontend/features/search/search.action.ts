"use server";
import { cookies } from "next/headers";
import { requestCountsForSession, searchForSession } from "./search.server";
import type { Scope } from "./search.types";

export async function searchAction(scope: Scope, term: string) {
  return searchForSession(await cookies(), scope, term);
}

export async function requestCountsAction(scope: Scope) {
  return requestCountsForSession(await cookies(), scope);
}

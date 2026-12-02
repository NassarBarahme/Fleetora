import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { returnPathFromReferer, signInPath, workspaceOf } from "./return-to";

/** OD-61: a server action whose session ended sends the user to their app's login and back. */
export async function redirectToSignIn(): Promise<never> {
  const returnTo = returnPathFromReferer((await headers()).get("referer"));
  redirect(signInPath(returnTo ? workspaceOf(returnTo) : "company", { returnTo, ended: true }));
}

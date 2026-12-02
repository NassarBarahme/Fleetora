import type { Metadata } from "next";
import { LoginForm } from "@/features/auth/login/login-form";
import { loginDestination } from "@/features/auth/login/login-destination";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ logout?: string; password?: string; reason?: string; next?: string }>;
}) {
  const params = await searchParams;
  const next = loginDestination("/app", params.next);
  return <LoginForm logoutUnconfirmed={params.logout === "unconfirmed"} passwordReset={params.password === "reset"} sessionEnded={params.reason === "expired"} returnTo={next === "/app" ? null : next} />;
}

import { LoginForm } from "@/features/auth/login/login-form";
import { loginDestination } from "@/features/auth/login/login-destination";

export default async function Page({ searchParams }: { searchParams: Promise<{ reason?: string; next?: string }> }) {
  const params = await searchParams;
  const next = loginDestination("/platform", params.next);
  return <LoginForm platform sessionEnded={params.reason === "expired"} returnTo={next === "/platform" ? null : next} />;
}

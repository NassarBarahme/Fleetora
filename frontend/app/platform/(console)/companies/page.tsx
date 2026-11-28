import { PlatformCompanies } from "@/features/companies/platform-companies";
export default async function Page({ searchParams }: { searchParams: Promise<{ status?: string | string[] }> }) {
  const params = await searchParams;
  return <PlatformCompanies initialStatus={typeof params.status === "string" ? params.status : ""} />;
}

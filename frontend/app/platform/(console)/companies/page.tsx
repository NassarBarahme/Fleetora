import { PlatformCompanies } from "@/features/companies/platform-companies";
// OD-75: status, plan and page live in the URL and are read on the client (useSearchParams).
export default function Page() {
  return <PlatformCompanies />;
}

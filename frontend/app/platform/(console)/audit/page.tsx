import { PlatformAudit } from "@/features/audit/platform-audit";
// BR-053 / OD-79 / OD-80: filters live in the URL and are read on the client (useSearchParams).
export default function Page() {
  return <PlatformAudit />;
}

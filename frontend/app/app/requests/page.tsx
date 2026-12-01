import { Suspense } from "react";
import { MerchantRequestsWorkspace } from "@/features/merchant-requests/requests-workspace";

// The open tab lives in the URL and is read on the client (useSearchParams).
export default function MerchantRequestsPage() {
  return (
    <Suspense>
      <MerchantRequestsWorkspace />
    </Suspense>
  );
}

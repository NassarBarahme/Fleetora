import type { Metadata } from "next";
import { Suspense } from "react";
import { MerchantsList } from "@/features/operations/components/merchants-list";

export const metadata: Metadata = { title: "Merchants" };

// OD-43: the tab lives in the URL and is read on the client (useSearchParams).
export default function MerchantsPage() {
  return (
    <Suspense>
      <MerchantsList />
    </Suspense>
  );
}

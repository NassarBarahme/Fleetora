import { Suspense } from "react";
import { ParcelsList } from "@/features/operations/components/parcels-list";

// OD-26: filters live in the URL and are read on the client (useSearchParams).
export default function Page() {
  return (
    <Suspense>
      <ParcelsList />
    </Suspense>
  );
}

import { Suspense } from "react";
import { PickupsWorkspace } from "@/features/pickups/pickups-workspace";

// OD-42: the status tab lives in the URL and is read on the client (useSearchParams).
export default function PickupsPage() {
  return (
    <Suspense>
      <PickupsWorkspace />
    </Suspense>
  );
}

import type { Metadata } from "next";
import { Suspense } from "react";
import { DriversDirectory } from "@/features/drivers/components/drivers-directory";

export const metadata: Metadata = { title: "Drivers" };

// OD-44: the tab lives in the URL and is read on the client (useSearchParams).
export default function DriversPage() {
  return (
    <Suspense>
      <DriversDirectory />
    </Suspense>
  );
}

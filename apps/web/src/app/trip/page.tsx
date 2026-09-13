import type { Metadata } from "next";
import { Suspense } from "react";

import TripView from "@/components/trip/TripView";
import { PageSpinner } from "@/components/ui";

export const metadata: Metadata = { title: "여행 계획" };

// The plan id lives in the query string (not a dynamic segment) so one cached shell serves every
// plan offline; the plan itself is read from IndexedDB on the device.
export default function TripPage() {
  return (
    <Suspense fallback={<PageSpinner />}>
      <TripView />
    </Suspense>
  );
}

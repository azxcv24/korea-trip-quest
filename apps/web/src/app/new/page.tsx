import type { Metadata } from "next";
import { Suspense } from "react";

import TripBuilder from "@/components/builder/TripBuilder";
import { PageSpinner } from "@/components/ui";

export const metadata: Metadata = { title: "새 여행 만들기" };

export default function NewTripPage() {
  return (
    <Suspense fallback={<PageSpinner />}>
      <TripBuilder />
    </Suspense>
  );
}

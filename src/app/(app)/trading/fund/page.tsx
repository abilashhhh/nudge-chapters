"use client";

import { Suspense } from "react";
import { FundPageScreen } from "@/components/v2/fund-page";

export default function Page() {
  return (
    <Suspense>
      <FundPageScreen />
    </Suspense>
  );
}

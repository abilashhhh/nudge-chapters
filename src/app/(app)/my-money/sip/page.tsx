"use client";

import { Suspense } from "react";
import { MetalSipScreen } from "@/components/v2/gold-sip";

export default function Page() {
  return (
    <Suspense>
      <MetalSipScreen />
    </Suspense>
  );
}

"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Extraction runs on the queue, so the page that kicked it off has nothing to
 * show yet. Poll until the call reaches a terminal state rather than making
 * the user reload by hand.
 */
export function RefreshWhileProcessing({ active }: { active: boolean }) {
  const router = useRouter();

  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(id);
  }, [active, router]);

  return null;
}

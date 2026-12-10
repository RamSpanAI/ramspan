"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Keeps a page's live numbers current: refreshes the server data every half minute while the tab is visible. */
export function LiveRefresh({ seconds = 30, label = "Updated live" }: { seconds?: number; label?: string }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, seconds * 1000);
    return () => clearInterval(id);
  }, [router, seconds]);
  return (
    <span
      title={`Refreshes every ${seconds} seconds`}
      className="inline-flex select-none items-center gap-2 whitespace-nowrap rounded-full border border-line bg-bg px-2.5 py-1 text-[12px] text-muted"
    >
      <span aria-hidden className="live-dot text-ok" />
      {label}
    </span>
  );
}

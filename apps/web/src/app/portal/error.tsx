"use client";

import { btn } from "@/components/portal/button";
import Link from "next/link";

/** Anything unexpected in the client area: a calm page with a way forward, never a stack trace. */
export default function PortalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto w-full max-w-[820px] px-5 pb-24 pt-12 sm:px-8 sm:pt-16">
      <div className="rounded-[var(--radius-card)] border border-dashed border-line-strong bg-surface/60 px-6 py-16 text-center">
        <p className="eyebrow">Client portal</p>
        <h1 className="font-display mx-auto mt-4 max-w-lg text-[30px] leading-tight text-text">
          This page is taking a moment to load
        </h1>
        <p className="mx-auto mt-3 max-w-md text-[15px] leading-relaxed text-muted">
          The client service is busy for a moment. Your requests and calls are safe; try again shortly.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-2">
          <button type="button" onClick={reset} className={btn({ variant: "primary" })}>
            Try again
          </button>
          <Link href="/" className={btn({ variant: "secondary" })}>
            Back to ramspan.com
          </Link>
        </div>
      </div>
    </div>
  );
}

import { btn } from "@/components/portal/button";
import { ArrowRight } from "@/components/portal/icons";
import { Panel } from "@/components/portal/page";
import { measuredGain } from "@/lib/estimate";
import { pct, type ProfileLive } from "@/lib/portal-types";
import Link from "next/link";

/** A small calculator, drawn like the portal's other line icons. */
function CalculatorIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="5" y="3.5" width="14" height="17" rx="2.5" />
      <path d="M8.5 7.5h7" />
      <path d="M8.75 11.5h.01M12 11.5h.01M15.25 11.5h.01M8.75 14.75h.01M12 14.75h.01M15.25 14.75h.01M8.75 17.5h.01M12 17.5h3.25" />
    </svg>
  );
}

/** The overview's way into the savings estimate. */
export function EstimateCard({ profile }: { profile: ProfileLive | null }) {
  const gain = measuredGain(profile);
  return (
    <Panel className="overflow-hidden" aria-labelledby="estimate-card">
      <div className="p-6">
        <div className="flex items-center justify-between gap-3">
          <p className="eyebrow">Savings estimate</p>
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-accent-quiet text-accent-ink">
            <CalculatorIcon size={17} />
          </span>
        </div>
        <h2 id="estimate-card" className="mt-2 text-[16px] font-semibold leading-snug tracking-[-0.01em] text-text">
          {gain !== null && profile ? (
            <>
              What <span className="text-accent-ink">{pct(profile.gain_pct)}</span> is worth on your GPUs
            </>
          ) : (
            "What a faster engine is worth on your GPUs"
          )}
        </h2>
        <p className="mt-1.5 text-[14px] leading-relaxed text-muted">
          Enter your GPUs and your own price per GPU{"\u2011"}hour. We work out the saving a month and a year from our
          measured result for that setup.
        </p>
        <Link href="/portal/estimate" className={btn({ variant: "secondary", className: "mt-5" })}>
          Estimate your savings <ArrowRight size={16} />
        </Link>
      </div>
    </Panel>
  );
}

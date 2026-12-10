import { pct, shortDate, type ProfileLive } from "@/lib/portal-types";
import clsx from "clsx";

const rps = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toFixed(3));

/** Baseline against champion, as two capacity bars. */
export function CapacityBars({ profile, tone = "surface" }: { profile: ProfileLive; tone?: "surface" | "band" }) {
  const peak = Math.max(profile.baseline_rps ?? 0, profile.champion_rps ?? 0, 0.001);
  const rows: [string, number | null, boolean][] = [
    ["Tuned baseline", profile.baseline_rps, false],
    [
      profile.champion_version ? `Champion v${profile.champion_version}` : "Champion",
      profile.champion_rps,
      true,
    ],
  ];
  return (
    <ul className="space-y-3.5" aria-label="Requests per second on one GPU">
      {rows.map(([label, value, champ], i) => (
        <li key={label}>
          <div className="flex items-baseline justify-between gap-3 text-[13px]">
            <span className={clsx(tone === "band" ? "text-on-band/80" : "text-muted", champ && "font-medium")}>
              {label}
            </span>
            <span
              className={clsx(
                "num font-mono text-[12.5px]",
                tone === "band" ? "text-on-band" : champ ? "text-text" : "text-muted",
              )}
            >
              {rps(value)} req/s
            </span>
          </div>
          <div className={clsx("mt-1.5 h-2 rounded-full", tone === "band" ? "bg-on-band/10" : "bg-surface-3")}>
            <div
              className={clsx(
                "bar-grow h-full rounded-full",
                champ ? "bg-accent" : tone === "band" ? "bg-on-band/35" : "bg-line-strong",
              )}
              style={{
                width: `${Math.max(4, Math.round(((value ?? 0) / peak) * 100))}%`,
                animationDelay: `${200 + i * 200}ms`,
              }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** The open profile as proof: the landing hero and the sign-in pages. */
export function ProofCard({ profile, className }: { profile: ProfileLive; className?: string }) {
  return (
    <div
      className={clsx("overflow-hidden rounded-[20px] border border-line bg-surface/90 backdrop-blur", className)}
      style={{ boxShadow: "var(--shadow-lift)" }}
    >
      <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-5">
        <div className="min-w-0">
          <p className="eyebrow">Live profile</p>
          <p className="mt-1.5 text-[15px] font-semibold leading-snug tracking-[-0.01em] text-text">
            {profile.title}
          </p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-2 rounded-full border border-line bg-bg px-2.5 py-1 text-[12px] text-muted">
          <span aria-hidden className="live-dot text-ok" />
          Live
        </span>
      </div>
      <div className="px-6 py-6">
        <p className="eyebrow">More requests per GPU</p>
        <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="font-display text-[56px] leading-none text-accent-ink">{pct(profile.gain_pct)}</span>
          <span className="text-[14px] leading-snug text-muted">
            than the tuned baseline,
            <br className="hidden sm:inline" /> same GPU, same latency rules
          </span>
        </div>
        <div className="mt-7">
          <CapacityBars profile={profile} />
        </div>
      </div>
      <dl className="grid grid-cols-2 border-t border-line">
        <div className="border-r border-line px-6 py-4">
          <dt className="eyebrow text-[10px]">Champion since</dt>
          <dd className="num mt-1 font-mono text-[14px] text-text">{shortDate(profile.champion_since)}</dd>
        </div>
        <div className="px-6 py-4">
          <dt className="eyebrow text-[10px]">Miner submissions</dt>
          <dd className="num mt-1 font-mono text-[14px] text-text">{profile.submissions_total ?? "—"}</dd>
        </div>
      </dl>
    </div>
  );
}

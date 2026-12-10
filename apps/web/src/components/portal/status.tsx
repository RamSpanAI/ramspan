import { CheckIcon } from "@/components/portal/icons";
import { Pill } from "@/components/ui";
import {
  isClosed,
  reachedIndex,
  STATUS_LABEL,
  STEPS,
  type RequestEvent,
  type RequestStatus,
} from "@/lib/portal-types";
import clsx from "clsx";

const TONE: Record<RequestStatus, "neutral" | "info" | "accent" | "ok"> = {
  submitted: "neutral",
  in_review: "info",
  accepted: "info",
  live: "accent",
  improved: "ok",
  deployed: "ok",
  declined: "neutral",
  withdrawn: "neutral",
};

export function RequestStatusPill({ status, label }: { status: RequestStatus; label?: string }) {
  if (status === "live") {
    return (
      <span className="inline-flex items-center gap-2 whitespace-nowrap rounded-full bg-accent-quiet px-2.5 py-[3px] text-[12px] font-medium leading-none text-accent-ink">
        <span aria-hidden className="live-dot" />
        {label ?? STATUS_LABEL[status]}
      </span>
    );
  }
  return (
    <Pill tone={TONE[status]} dot>
      {label ?? STATUS_LABEL[status]}
    </Pill>
  );
}

export function MatchBadge({ compact }: { compact?: boolean }) {
  return (
    <span
      title="Your GPU, model and engine match a live profile"
      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-ok/30 px-2.5 py-[3px] text-[12px] font-medium leading-none text-ok"
    >
      <CheckIcon size={13} />
      {compact ? "Live match" : "Matches a live profile"}
    </span>
  );
}

/** Six short segments, filled up to the request's step. */
export function MiniStepper({ status }: { status: RequestStatus }) {
  const at = reachedIndex(status);
  const closed = isClosed(status);
  return (
    <div className="flex items-center gap-1" role="img" aria-label={progressLabel(status)}>
      {STEPS.map((s, i) => (
        <span
          key={s}
          className={clsx(
            "h-1.5 flex-1 rounded-full",
            closed
              ? "bg-surface-3"
              : i < at
                ? "bg-accent/70"
                : i === at
                  ? "bg-accent"
                  : "bg-surface-3",
          )}
        />
      ))}
    </div>
  );
}

function progressLabel(status: RequestStatus): string {
  if (isClosed(status)) return STATUS_LABEL[status];
  return `Step ${STEPS.indexOf(status) + 1} of ${STEPS.length}: ${STATUS_LABEL[status]}`;
}

/** The full progress stepper: horizontal from tablet width, vertical on phones. */
export function Stepper({
  status,
  events,
}: {
  status: RequestStatus;
  events: RequestEvent[];
}) {
  const closed = isClosed(status);
  const at = reachedIndex(status, events);
  const reachedAt = (s: RequestStatus) => {
    const e = events.find((ev) => ev.status === s);
    return e ? e.at : null;
  };
  return (
    <ol aria-label="Progress" className="grid gap-0 sm:grid-cols-6">
      {STEPS.map((s, i) => {
        const done = i < at || (i === at && closed) || (i === at && s === "deployed");
        const current = !closed && i === at && s !== "deployed";
        const future = i > at;
        const when = reachedAt(s);
        return (
          <li
            key={s}
            aria-current={current ? "step" : undefined}
            className="relative flex gap-3 pb-6 last:pb-0 sm:block sm:pb-0"
          >
            {/* connector */}
            {i < STEPS.length - 1 && (
              <span
                aria-hidden
                className={clsx(
                  "absolute left-[13px] top-7 h-[calc(100%-28px)] w-[2px] sm:left-[calc(28px+6px)] sm:right-[6px] sm:top-[13px] sm:h-[2px] sm:w-auto",
                  i < at && !closed ? "bg-accent/70" : "bg-line",
                )}
              />
            )}
            <span
              aria-hidden
              className={clsx(
                "relative z-[1] flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 text-[12px] font-semibold",
                closed
                  ? i <= at
                    ? "border-line-strong bg-surface-2 text-muted"
                    : "border-line bg-surface text-faint"
                  : done
                    ? "border-accent bg-accent text-on-accent"
                    : current
                      ? "border-accent bg-surface text-accent-ink shadow-[0_0_0_4px_var(--accent-quiet)]"
                      : "border-line-strong bg-surface text-faint",
              )}
            >
              {(done && !closed) || (closed && i <= at) ? <CheckIcon size={14} /> : <span className="num font-mono">{i + 1}</span>}
            </span>
            <div className="min-w-0 pt-0.5 sm:mt-3 sm:pr-3 sm:pt-0">
              <p
                className={clsx(
                  "text-[14px] leading-snug sm:text-[13.5px]",
                  current ? "font-semibold text-text" : future || closed ? "text-muted" : "font-medium text-text",
                )}
              >
                {STATUS_LABEL[s]}
                <span className="sr-only">
                  {current ? " (current step)" : done ? " (done)" : " (next)"}
                </span>
              </p>
              {when && !future && (
                <p className="num mt-0.5 font-mono text-[11.5px] text-faint">
                  {new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(
                    new Date(when),
                  )}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

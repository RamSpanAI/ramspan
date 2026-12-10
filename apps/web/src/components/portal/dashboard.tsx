import { cancelCallAction } from "@/app/portal/actions";
import { TimeAgo } from "@/components/client";
import { btn } from "@/components/portal/button";
import { UpcomingCall } from "@/components/portal/call-card";
import {
  ArrowRight,
  CalendarIcon,
  ChevronRight,
  LayersIcon,
  PlusIcon,
  RocketIcon,
  SparkIcon,
} from "@/components/portal/icons";
import { EstimateCard } from "@/components/portal/estimate-card";
import { CapacityBars } from "@/components/portal/live-profile";
import { Panel, PortalHeader, PortalPage, SectionTitle } from "@/components/portal/page";
import { MatchBadge, MiniStepper, RequestStatusPill } from "@/components/portal/status";
import {
  firstName,
  isChangeable,
  isClosed,
  isUpcoming,
  pct,
  shortDate,
  STATUS_MESSAGE,
  STEPS,
  type Account,
  type Booking,
  type ProfileLive,
  type RequestSummary,
} from "@/lib/portal-types";
import Link from "next/link";
import type { ReactNode } from "react";

export function PortalDashboard({
  account,
  requests,
  bookings,
  profile,
}: {
  account: Account;
  requests: RequestSummary[];
  bookings: Booking[];
  profile: ProfileLive | null;
}) {
  const open = requests.filter((r) => !isClosed(r.status));
  const closed = requests.filter((r) => isClosed(r.status));
  const next = bookings.find(isUpcoming) ?? null;
  const first = requests.length === 0;
  const titleById = new Map(requests.map((r) => [r.id, r.title]));
  return (
    <PortalPage>
      <PortalHeader
        eyebrow={account.company}
        title={first ? <>Welcome, {firstName(account.name)}.</> : <>Welcome back, {firstName(account.name)}.</>}
        lede={
          first
            ? "Your account is ready. Start with your setup, or talk it through with the team first."
            : summary(open)
        }
        actions={
          !first && (
            <>
              <Link href="/portal/calls/book" className={btn({ variant: "secondary" })}>
                <CalendarIcon size={16} />
                Book a call
              </Link>
              <Link href="/portal/requests/new" className={btn({ variant: "primary" })}>
                <PlusIcon size={16} />
                New request
              </Link>
            </>
          )
        }
      />

      <div className="mt-10 grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-[auto_1fr]">
        <div className="order-2 min-w-0 lg:order-none lg:col-start-1 lg:row-span-2 lg:row-start-1">
          {first ? (
            <FirstSteps />
          ) : (
            <section aria-labelledby="requests-title">
              <SectionTitle id="requests-title" title="Your requests" count={open.length} />
              {open.length ? (
                <ul className="space-y-4">
                  {open.map((r) => (
                    <li key={r.id}>
                      <RequestCard r={r} />
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="rounded-[var(--radius-card)] border border-dashed border-line-strong bg-surface/50 px-6 py-10 text-center">
                  <p className="text-[16px] font-semibold text-text">All caught up</p>
                  <p className="mx-auto mt-1.5 max-w-sm text-[14px] text-muted">
                    Send a new request whenever your setup changes or you add a model.
                  </p>
                  <Link href="/portal/requests/new" className={btn({ variant: "primary", className: "mt-5" })}>
                    <PlusIcon size={16} />
                    New request
                  </Link>
                </div>
              )}
              {closed.length > 0 && (
                <details className="group mt-8">
                  <summary className="inline-flex cursor-pointer list-none items-center gap-2 rounded-[8px] text-[14px] font-medium text-muted hover:text-text [&::-webkit-details-marker]:hidden">
                    <ChevronRight size={15} className="transition-transform group-open:rotate-90" />
                    Closed and withdrawn ({closed.length})
                  </summary>
                  <ul className="mt-4 space-y-3">
                    {closed.map((r) => (
                      <li key={r.id}>
                        <RequestCard r={r} />
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          )}
        </div>

        {(next || !first) && (
          <Panel className="order-1 p-6 lg:order-none lg:col-start-2 lg:row-start-1" aria-labelledby="next-call">
            <p id="next-call" className="eyebrow mb-4">
              {next ? "Next call" : "Talk to the team"}
            </p>
            {next ? (
              <UpcomingCall
                call={next}
                cancel={cancelCallAction.bind(null, next.id, "/portal")}
                changeable={isChangeable(next)}
                requestTitle={next.request_id ? titleById.get(next.request_id) : null}
              />
            ) : (
              <div>
                <p className="text-[16px] font-semibold text-text">Book a call</p>
                <p className="mt-1.5 text-[14px] leading-relaxed text-muted">
                  Pick a time that suits you. We&apos;ll go through your setup, your results and how to roll out a
                  faster engine.
                </p>
                <Link href="/portal/calls/book" className={btn({ variant: "secondary", className: "mt-5" })}>
                  <CalendarIcon size={16} />
                  Pick a time
                </Link>
              </div>
            )}
          </Panel>
        )}
        <div className="order-3 grid gap-8 lg:order-none lg:col-start-2 lg:row-start-2">
          {profile && <LiveProfilePanel profile={profile} />}
          <EstimateCard profile={profile} />
        </div>
      </div>
    </PortalPage>
  );
}

function summary(open: RequestSummary[]): ReactNode {
  if (!open.length) return "Everything you've sent is closed. Start a new request whenever you're ready.";
  const live = open.filter((r) => r.status === "live").length;
  const ready = open.filter((r) => r.status === "improved").length;
  const parts = [`${open.length} open request${open.length === 1 ? "" : "s"}`];
  if (ready) parts.push(`${ready} with a faster engine ready`);
  if (live) parts.push(`${live} with miners competing`);
  return parts.join(" · ");
}

function titleParts(title: string): ReactNode {
  const parts = title.split(" · ");
  return parts.map((p, i) => (
    <span key={i}>
      {p}
      {i < parts.length - 1 && (
        <>
          <span aria-hidden className="mx-1.5 text-faint">
            ·
          </span>
          <wbr />
        </>
      )}
    </span>
  ));
}

export function RequestCard({ r }: { r: RequestSummary }) {
  const closed = isClosed(r.status);
  const step = STEPS.indexOf(r.status);
  return (
    <Link
      href={`/portal/requests/${r.id}`}
      className="group block rounded-[var(--radius-card)] border border-line bg-surface p-5 transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-px hover:border-line-strong hover:shadow-[var(--shadow-lift)] sm:p-6"
      style={{ boxShadow: "var(--shadow)" }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <RequestStatusPill status={r.status} label={r.status_label} />
        {r.matched && !closed && <MatchBadge compact />}
        <span className="ml-auto text-[12.5px] text-faint">
          Updated <TimeAgo at={r.updated_at} />
        </span>
      </div>
      <p className="mt-3.5 text-pretty text-[16.5px] font-semibold leading-snug tracking-[-0.01em] text-text">
        {titleParts(r.title)}
      </p>
      <p className="mt-1.5 text-[14px] leading-relaxed text-muted">
        {closed ? `Sent ${shortDate(r.created_at)}` : STATUS_MESSAGE[r.status]}
      </p>
      {!closed && (
        <div className="mt-5 flex items-center gap-4">
          <div className="min-w-0 flex-1">
            <MiniStepper status={r.status} />
          </div>
          <span className="num shrink-0 font-mono text-[12px] text-faint">
            {step + 1}/{STEPS.length}
          </span>
          <span className="flex shrink-0 items-center gap-1 text-[13px] font-medium text-text transition-colors group-hover:text-accent-ink">
            Open <ChevronRight size={15} className="transition-transform group-hover:translate-x-0.5" />
          </span>
        </div>
      )}
    </Link>
  );
}

function FirstSteps() {
  const steps: [ReactNode, string, string][] = [
    [<LayersIcon key="a" size={18} />, "Tell us your setup", "GPUs, model and engine, traffic, goals."],
    [<SparkIcon key="b" size={18} />, "Miners compete", "Every gain is measured on the same GPU."],
    [<RocketIcon key="c" size={18} />, "Deploy", "A Dockerfile and run command for your fleet."],
  ];
  return (
    <section
      className="relative overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface"
      style={{ boxShadow: "var(--shadow)" }}
    >
      <div aria-hidden className="grid-paper pointer-events-none absolute inset-0" />
      <div aria-hidden className="glow pointer-events-none absolute -right-32 -top-40 h-[460px] w-[460px]" />
      <div className="relative p-7 sm:p-10">
        <p className="eyebrow">Get started</p>
        <h2 className="font-display text-balance mt-4 max-w-xl text-[30px] leading-[1.1] text-text sm:text-[38px]">
          Let&apos;s start with <span className="display-accent">your setup.</span>
        </h2>
        <p className="mt-4 max-w-xl text-[15.5px] leading-relaxed text-muted">
          Describe your GPUs, model, engine and traffic in four short steps. If it matches a live profile, you&apos;ll
          see its results right after you send it.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/portal/requests/new" className={btn({ variant: "primary", size: "lg" })}>
            Describe your setup <ArrowRight size={17} />
          </Link>
          <Link href="/portal/calls/book" className={btn({ variant: "secondary", size: "lg" })}>
            Book a call first
          </Link>
        </div>
        <ol className="mt-10 grid gap-4 border-t border-line pt-7 sm:grid-cols-3">
          {steps.map(([icon, head, body], i) => (
            <li key={head} className="flex gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-quiet text-accent-ink">
                {icon}
              </span>
              <div className="min-w-0">
                <p className="text-[14px] font-semibold text-text">
                  <span className="num mr-1.5 font-mono text-[12px] text-faint">{i + 1}</span>
                  {head}
                </p>
                <p className="mt-0.5 text-[13px] leading-snug text-muted">{body}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function LiveProfilePanel({ profile }: { profile: ProfileLive }) {
  return (
    <Panel className="p-6" aria-labelledby="live-profile">
      <div className="flex items-center justify-between gap-3">
        <p id="live-profile" className="eyebrow">
          Live profile
        </p>
        <span className="inline-flex items-center gap-2 text-[12px] text-muted">
          <span aria-hidden className="live-dot text-ok" />
          Updated live
        </span>
      </div>
      <p className="mt-3 text-[14.5px] font-semibold leading-snug text-text">{profile.title}</p>
      <div className="mt-4 flex items-baseline gap-2.5">
        <span className="font-display text-[40px] leading-none text-accent-ink">{pct(profile.gain_pct)}</span>
        <span className="text-[13px] leading-snug text-muted">more requests per GPU</span>
      </div>
      <div className="mt-5">
        <CapacityBars profile={profile} />
      </div>
      <p className="mt-5 border-t border-line pt-4 text-[13px] leading-relaxed text-muted">
        Champion v{profile.champion_version} since {shortDate(profile.champion_since)}. Same GPU, same latency rules.{" "}
        <Link href="/docs/rules" className="link">
          How it&apos;s measured
        </Link>
      </p>
    </Panel>
  );
}

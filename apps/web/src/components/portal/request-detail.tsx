import { withdrawRequestAction } from "@/app/portal/actions";
import { TimeAgo } from "@/components/client";
import { btn } from "@/components/portal/button";
import { CodeBlock, CopyButton } from "@/components/portal/code-block";
import { ConfirmDialog } from "@/components/portal/dialog";
import {
  ArrowRight,
  CalendarIcon,
  CheckIcon,
  ChevronDown,
  EditIcon,
  ExternalIcon,
  MessageIcon,
  PlusIcon,
  RocketIcon,
  ShieldIcon,
  SparkIcon,
  TargetIcon,
} from "@/components/portal/icons";
import { CapacityBars } from "@/components/portal/live-profile";
import { LiveRefresh } from "@/components/portal/live-refresh";
import { BackLink, Panel, PortalPage } from "@/components/portal/page";
import { MatchBadge, RequestStatusPill, Stepper } from "@/components/portal/status";
import { Avatar } from "@/components/portal/account-menu";
import { estimateHref, lessTime } from "@/lib/estimate";
import {
  engineText,
  gpuText,
  initials,
  isClosed,
  isUpcoming,
  labelOf,
  num,
  pct,
  shortDate,
  STATUS_MESSAGE,
  type Booking,
  type DeploySteps,
  type Options,
  type ProfileLive,
  type RequestDetail,
} from "@/lib/portal-types";
import clsx from "clsx";
import Link from "next/link";
import type { ReactNode } from "react";

export function RequestDetailView({
  r,
  options,
  calls,
}: {
  r: RequestDetail;
  options: Options | null;
  calls: Booking[];
}) {
  const closed = isClosed(r.status);
  const messages = r.events.filter((e) => e.message && e.actor_kind !== "client");
  const declineNote = [...r.events].reverse().find((e) => e.status === "declined" && e.message)?.message;
  const upcomingCall = calls.find((b) => b.request_id === r.id && isUpcoming(b));
  return (
    <PortalPage>
      <BackLink href="/portal">Your requests</BackLink>
      <header className="rise">
        <div className="flex flex-wrap items-center gap-2">
          <RequestStatusPill status={r.status} label={r.status_label} />
          {r.matched && !closed && <MatchBadge />}
          {!closed && <TargetChip r={r} />}
        </div>
        <h1 className="font-display mt-4 max-w-5xl text-[28px] leading-[1.15] text-text sm:text-[38px]">
          {r.title.split(" · ").map((part, i, all) => (
            <span key={i} className="inline-block max-w-full break-words">
              {part}
              {i < all.length - 1 && (
                <span aria-hidden className="mx-2 text-faint">
                  ·
                </span>
              )}
            </span>
          ))}
        </h1>
        <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13.5px] text-muted">
          <span>Sent {shortDate(r.created_at)}</span>
          <span aria-hidden className="text-faint">
            ·
          </span>
          <span>
            Updated <TimeAgo at={r.updated_at} />
          </span>
          <span aria-hidden className="text-faint">
            ·
          </span>
          <span className="num font-mono text-[12.5px] text-faint">{r.id}</span>
        </p>
      </header>

      <Panel className="rise rise-1 mt-8 px-6 py-6 sm:px-8 sm:py-7" aria-labelledby="progress-title">
        <h2 id="progress-title" className="sr-only">
          Progress
        </h2>
        <Stepper status={r.status} events={r.events} />
        <div
          className={clsx(
            "mt-7 flex flex-wrap items-start gap-3 rounded-[var(--radius-sm)] px-4 py-3.5 text-[14.5px] leading-relaxed",
            closed ? "bg-surface-2 text-muted" : "bg-accent-quiet/60 text-text",
          )}
        >
          {r.status === "declined" ? (
            <span>
              <span className="font-semibold text-text">This request is closed.</span>{" "}
              {r.status_note ?? declineNote ?? "The team left a note in the messages below."}
            </span>
          ) : r.status === "withdrawn" ? (
            <span>
              {r.status_note ?? STATUS_MESSAGE.withdrawn}{" "}
              <Link href="/portal/requests/new" className="link">
                Start a new request
              </Link>{" "}
              whenever you&apos;re ready.
            </span>
          ) : (
            <span>
              <span className="font-semibold">{r.status_label}.</span> {r.status_note ?? STATUS_MESSAGE[r.status]}
            </span>
          )}
        </div>
      </Panel>

      <div className="mt-8 grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[auto_1fr]">
        <div className="order-2 grid min-w-0 gap-8 lg:order-none lg:col-start-1 lg:row-span-2 lg:row-start-1">
          {r.profile ? (
            <LiveResults profile={r.profile} />
          ) : (
            !closed && <ResultsPending status={r.status} />
          )}
          {r.deploy && <DeployPanel deploy={r.deploy} profile={r.profile} />}
          <Messages messages={messages} />
          <SetupCard r={r} options={options} />
        </div>
        <div className="order-1 grid gap-6 lg:order-none lg:col-start-2 lg:row-start-1">
          <NextStep r={r} upcomingCall={upcomingCall} />
          {!closed && <TargetPanel r={r} />}
        </div>
        <aside className="order-3 grid gap-6 lg:order-none lg:col-start-2 lg:row-start-2">
          <Panel className="p-6" aria-labelledby="history-title">
            <h2 id="history-title" className="eyebrow">
              History
            </h2>
            <ol className="mt-4 space-y-3.5">
              {r.events
                .map((e, i) => ({ e, i }))
                .reverse()
                .map(({ e, i }, k) => (
                  <li key={i} className="flex gap-3 text-[13.5px]">
                    <span
                      aria-hidden
                      className={clsx(
                        "mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full",
                        k === 0 ? "bg-accent" : "bg-line-strong",
                      )}
                    />
                    <div className="min-w-0">
                      <p className="text-text">{historyLine(r.events, i)}</p>
                      <p className="num mt-0.5 font-mono text-[11.5px] text-faint">
                        {shortDate(e.at)}
                        {e.actor_kind === "team" && e.actor_name && !historyLine(r.events, i).includes(e.actor_name)
                          ? ` · ${e.actor_name}`
                          : ""}
                      </p>
                    </div>
                  </li>
                ))}
            </ol>
          </Panel>
          {r.can_withdraw && (
            <div className="px-1">
              <ConfirmDialog
                trigger="Withdraw this request"
                triggerClass="text-[13.5px] text-muted underline decoration-line-strong underline-offset-4 hover:text-danger hover:decoration-danger"
                title="Withdraw this request?"
                body="The team stops work on it, and it moves to your closed requests. You can send a new request any time."
                confirm="Withdraw request"
                pending="Withdrawing…"
                cancel="Keep request"
                action={withdrawRequestAction.bind(null, r.id)}
                reasonLabel="Tell us why"
                reasonPlaceholder="It helps us improve, and the team reads every note."
              />
            </div>
          )}
        </aside>
      </div>
    </PortalPage>
  );
}

function historyLine(events: RequestDetail["events"], index: number): string {
  const e = events[index];
  if (e.actor_kind === "client") {
    if (index === 0) return "You sent the request";
    if (e.status === "withdrawn") return "You withdrew the request";
    return "You updated the setup";
  }
  if (index > 0 && events[index - 1].status === e.status) {
    return e.actor_kind === "team" && e.actor_name ? `Message from ${e.actor_name}` : "Update from RamSpan";
  }
  return e.status_label;
}

function SectionHead({
  icon,
  title,
  aside,
  sub,
  id,
}: {
  icon: ReactNode;
  title: string;
  aside?: ReactNode;
  sub?: ReactNode;
  id?: string;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-6 py-5 sm:px-7">
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-2 text-text">
          {icon}
        </span>
        <div className="min-w-0">
          <h2 id={id} className="text-[16px] font-semibold tracking-[-0.01em] text-text">
            {title}
          </h2>
          {sub && <p className="mt-0.5 text-[13.5px] leading-snug text-muted">{sub}</p>}
        </div>
      </div>
      {aside}
    </div>
  );
}

function LiveResults({ profile }: { profile: ProfileLive }) {
  return (
    <Panel aria-labelledby="results-title">
      <SectionHead
        id="results-title"
        icon={<SparkIcon size={16} />}
        title="Live results"
        sub={profile.title}
        aside={<LiveRefresh />}
      />
      <div className="grid gap-8 px-6 py-6 sm:px-7 md:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] md:items-center">
        <div>
          <p className="font-display text-[60px] leading-none text-accent-ink">{pct(profile.gain_pct)}</p>
          <p className="mt-3 max-w-[260px] text-[14px] leading-relaxed text-muted">
            more requests per GPU than the tuned baseline, within the same latency rules.
          </p>
        </div>
        <CapacityBars profile={profile} />
      </div>
      <dl className="grid grid-cols-3 border-t border-line">
        <Cell label="Champion" value={profile.champion_version !== null ? `v${profile.champion_version}` : "—"} />
        <Cell label="Since" value={shortDate(profile.champion_since)} />
        <Cell label="Submissions" value={num(profile.submissions_total)} />
      </dl>
      <p className="border-t border-line px-6 py-4 text-[13px] leading-relaxed text-muted sm:px-7">
        Capacity is measured on one {profile.hardware} with the profile&apos;s pinned model and engine.{" "}
        <Link href="/docs/rules" className="link">
          How results are measured
        </Link>
      </p>
    </Panel>
  );
}

const PENDING: Record<string, string> = {
  submitted:
    "Your GPU, model and engine differ from the profiles live today, so results start once a profile pins this setup. The team reviews it first.",
  in_review:
    "We're reviewing your setup. Once a profile pins your GPU, model and engine, miners compete on it and the results appear here.",
  accepted:
    "We're preparing a profile for your setup and measuring its tuned baseline. Results appear here as soon as miners compete on it.",
};

/** In place of live results while no profile pins the setup yet: what happens, so the page reads complete. */
function ResultsPending({ status }: { status: string }) {
  const body =
    PENDING[status] ?? "Results appear here as soon as the first champion on your profile is measured.";
  return (
    <Panel aria-labelledby="results-title">
      <SectionHead
        id="results-title"
        icon={<SparkIcon size={16} />}
        title="Live results"
        sub="For a profile that pins your exact setup"
      />
      <div className="flex items-start gap-4 px-6 py-6 sm:px-7">
        <div className="hidden shrink-0 gap-1.5 pt-1 sm:grid" aria-hidden>
          <span className="block h-2 w-24 rounded-full bg-surface-3" />
          <span className="block h-2 w-16 rounded-full bg-surface-3" />
        </div>
        <p className="max-w-[560px] text-[14.5px] leading-relaxed text-muted">{body}</p>
      </div>
      <p className="border-t border-line px-6 py-4 text-[13px] leading-relaxed text-muted sm:px-7">
        Capacity is always measured on the profile&apos;s pinned GPU, model and engine.{" "}
        <Link href="/docs/rules" className="link">
          How results are measured
        </Link>
      </p>
    </Panel>
  );
}

function Cell({ label, value, className }: { label: string; value: ReactNode; className?: string }) {
  return (
    <div className={clsx("min-w-0 border-line px-4 py-4 sm:px-7 [&:not(:last-child)]:border-r", className)}>
      <dt className="eyebrow text-[10px]">{label}</dt>
      <dd className="num mt-1 font-mono text-[13.5px] text-text sm:text-[15px]">{value}</dd>
    </div>
  );
}

function DeployPanel({ deploy, profile }: { deploy: DeploySteps; profile: ProfileLive | null }) {
  const args = deploy.engine_args.join(" \\\n  ");
  return (
    <Panel aria-labelledby="deploy-title" id="deploy">
      <SectionHead
        id="deploy-title"
        icon={<RocketIcon size={16} />}
        title="Deploy the faster engine"
        sub={
          profile?.champion_version
            ? `Champion v${profile.champion_version}, built on the engine image you run today.`
            : "Built on the engine image you run today."
        }
      />
      <ol className="space-y-7 px-6 py-6 sm:px-7">
        <DeployStep
          n={1}
          title="Build the image"
          body={
            <>
              Starts from <code className="font-mono text-[12.5px] text-text">{deploy.base_image}</code> and applies the
              verified patch.
            </>
          }
        >
          <CodeBlock title="Dockerfile" code={deploy.dockerfile} />
        </DeployStep>
        <DeployStep n={2} title="Run it" body="Build once, then start the engine on each GPU host as you do today.">
          <CodeBlock title="Terminal" code={deploy.run_command} language="shell" />
        </DeployStep>
        <li className="sm:pl-[44px]">
          <details className="group rounded-[var(--radius-sm)] border border-line">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-[14px] [&::-webkit-details-marker]:hidden">
              <span>
                <span className="font-medium text-text">Engine arguments on their own</span>
                <span className="ml-2 text-muted">{deploy.engine_args.length} tuned flags</span>
              </span>
              <ChevronDown size={16} className="shrink-0 text-muted transition-transform group-open:rotate-180" />
            </summary>
            <div className="border-t border-line px-4 py-4">
              <p className="mb-3 text-[13.5px] leading-relaxed text-muted">
                The flags the champion was measured with, already in the run command above. Keep them when you add your
                own.
              </p>
              <CodeBlock title="Arguments" code={args} />
            </div>
          </details>
        </li>
      </ol>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-6 py-4 sm:px-7">
        <p className="flex items-start gap-2 text-[13.5px] leading-snug text-muted">
          <ShieldIcon size={16} className="mt-px shrink-0 text-ok" />
          <span>{deploy.note}</span>
        </p>
        <span className="flex flex-wrap items-center gap-1">
          {(deploy.patch_urls?.length ? deploy.patch_urls : [deploy.patch_url]).map((url, i, all) => (
            <a key={url} href={url} className={btn({ variant: "quiet", size: "sm" })} target="_blank" rel="noreferrer">
              {all.length > 1 ? `Patch ${i + 1}` : "Patch"} <ExternalIcon size={13} />
            </a>
          ))}
          <CopyButton value={deploy.patch_url} label="Copy link" />
        </span>
      </div>
    </Panel>
  );
}

function DeployStep({ n, title, body, children }: { n: number; title: string; body: ReactNode; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[28px_minmax(0,1fr)] gap-x-3 gap-y-3 sm:gap-x-4">
      <span className="num flex h-7 w-7 items-center justify-center rounded-full border border-line-strong font-mono text-[12px] text-accent-ink">
        {n}
      </span>
      <div className="min-w-0">
        <p className="text-[15px] font-semibold text-text">{title}</p>
        <p className="mt-0.5 text-[13.5px] leading-relaxed text-muted">{body}</p>
      </div>
      <div className="col-span-2 min-w-0 sm:col-span-1 sm:col-start-2">{children}</div>
    </li>
  );
}

function Messages({ messages }: { messages: RequestDetail["events"] }) {
  return (
    <Panel aria-labelledby="messages-title">
      <SectionHead
        id="messages-title"
        icon={<MessageIcon size={16} />}
        title="Messages from the team"
        aside={
          messages.length ? <span className="num font-mono text-[12px] text-faint">{messages.length}</span> : undefined
        }
      />
      {messages.length ? (
        <ol className="space-y-5 px-6 py-6 sm:px-7">
          {[...messages].reverse().map((m, i) => (
            <li key={i} className="flex gap-3.5">
              {m.actor_kind === "team" && m.actor_name ? (
                <Avatar name={m.actor_name} size={34} />
              ) : (
                <span
                  aria-hidden
                  className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-accent-quiet text-[12px] font-semibold text-accent-ink"
                >
                  {initials("Ram Span")}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
                  <span className="font-semibold text-text">
                    {m.actor_kind === "team" && m.actor_name ? m.actor_name : "RamSpan"}
                  </span>
                  <span className="text-faint">{m.actor_kind === "team" ? "RamSpan team" : "Update"}</span>
                  <span className="text-faint">·</span>
                  <span className="text-faint">
                    <TimeAgo at={m.at} />
                  </span>
                </p>
                <div className="mt-1.5 rounded-[4px_14px_14px_14px] border border-line bg-bg px-4 py-3 text-[14.5px] leading-relaxed text-text">
                  {m.message}
                </div>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <div className="px-6 py-10 text-center sm:px-7">
          <p className="text-[15px] font-medium text-text">The team writes here</p>
          <p className="mx-auto mt-1.5 max-w-sm text-[13.5px] leading-relaxed text-muted">
            When there&apos;s news about your request, the team&apos;s messages appear in this thread.
          </p>
        </div>
      )}
    </Panel>
  );
}

function SetupCard({ r, options }: { r: RequestDetail; options: Options | null }) {
  const s = r.setup;
  const o = options ?? undefined;
  const rows: [string, ReactNode][] = [
    ["GPUs", gpuText(s, o)],
    [
      "Model",
      <span key="m" className="break-all font-mono text-[13.5px]">
        {s.model.name}
      </span>,
    ],
    ["Quantization", labelOf(o?.quantizations, s.model.quantization)],
    ["Longest context", s.model.context_tokens ? `${num(s.model.context_tokens)} tokens` : "Not set"],
    ["Engine", engineText(s, o)],
    ["Kind of traffic", s.traffic.workloads.map((w) => labelOf(o?.workloads, w)).join(", ")],
    ["Typical request", `${num(s.traffic.prompt_tokens)} tokens in · ${num(s.traffic.output_tokens)} out`],
    ["Peak", s.traffic.peak_rps ? `${num(s.traffic.peak_rps)} req/s` : "Not set"],
    ["Multi-turn", s.traffic.multi_turn ? "Yes" : "No"],
    ["Priority", labelOf(o?.priorities, s.goals.priority)],
    [
      "Latency targets",
      [
        s.goals.ttft_ms ? `First token within ${num(s.goals.ttft_ms)} ms` : null,
        s.goals.tokens_per_s ? `${num(s.goals.tokens_per_s)} tokens/s` : null,
      ]
        .filter(Boolean)
        .join(" · ") || "None set",
    ],
    ["Your target", s.goals.target_gain_pct ? `+${s.goals.target_gain_pct}% more capacity` : "Not set"],
  ];
  return (
    <Panel aria-labelledby="setup-title">
      <SectionHead
        id="setup-title"
        icon={<EditIcon size={15} />}
        title="Your setup"
        aside={
          r.can_edit ? (
            <Link href={`/portal/requests/${r.id}/edit`} className={btn({ variant: "secondary", size: "sm" })}>
              <EditIcon size={14} /> Edit
            </Link>
          ) : undefined
        }
      />
      <dl className="grid gap-x-8 px-6 py-3 sm:grid-cols-2 sm:px-7">
        {rows.map(([k, v]) => (
          <div key={k} className="min-w-0 border-b border-line py-3 last:border-0 sm:[&:nth-last-child(2)]:border-0">
            <dt className="text-[12.5px] text-muted">{k}</dt>
            <dd className="mt-0.5 break-words text-[14.5px] text-text">{v}</dd>
          </div>
        ))}
      </dl>
      {r.notes && (
        <div className="border-t border-line px-6 py-5 sm:px-7">
          <p className="text-[12.5px] text-muted">Notes</p>
          <p className="mt-1 whitespace-pre-line text-[14.5px] leading-relaxed text-text">{r.notes}</p>
        </div>
      )}
      {!r.can_edit && !isClosed(r.status) && (
        <p className="border-t border-line px-6 py-4 text-[13px] text-muted sm:px-7">
          The setup is pinned so every result compares like with like. To change it,{" "}
          <Link href={`/portal/calls/book?request=${r.id}`} className="link">
            book a call
          </Link>
          .
        </p>
      )}
    </Panel>
  );
}

/** The target that counts: the one agreed with the team, else the client's own. */
function targetOf(r: RequestDetail): number | null {
  return r.agreed_target?.gain_pct ?? r.setup.goals.target_gain_pct ?? null;
}

/** Under the title: the target at a glance, and whether the team has agreed it. */
function TargetChip({ r }: { r: RequestDetail }) {
  const pct = targetOf(r);
  if (!pct) return null;
  return r.agreed_target ? (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-ok/30 bg-ok-quiet px-2.5 py-[3px] text-[12px] font-medium leading-none text-ok">
      <CheckIcon size={13} />
      Target +{pct}% · agreed with the RamSpan team
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-line-strong px-2.5 py-[3px] text-[12px] font-medium leading-none text-muted">
      <TargetIcon size={13} />
      Target +{pct}%
    </span>
  );
}

/** The client's target: agreed or still to confirm, what it means in GPU time, and what reaching it saves. */
function TargetPanel({ r }: { r: RequestDetail }) {
  const own = r.setup.goals.target_gain_pct ?? null;
  const agreed = r.agreed_target ?? null;
  const pct = targetOf(r);
  const savings = estimateHref(r.setup, r.id, pct);
  return (
    <Panel className="p-6" aria-labelledby="target-title">
      <div className="flex items-center justify-between gap-3">
        <p id="target-title" className="eyebrow">
          Your target
        </p>
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-accent-quiet text-accent-ink">
          <TargetIcon size={17} />
        </span>
      </div>
      {pct ? (
        <>
          <div className="mt-2 flex items-baseline gap-2.5">
            <span className="num font-display text-[40px] leading-none text-accent-ink">+{pct}%</span>
            <span className="text-[13px] leading-snug text-muted">more capacity on the same GPUs</span>
          </div>
          {agreed ? (
            <div className="mt-4 flex items-start gap-2.5 rounded-[10px] border border-ok/30 bg-ok-quiet px-3 py-2.5">
              <span className="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ok text-on-accent">
                <CheckIcon size={12} />
              </span>
              <p className="text-[13px] leading-snug">
                <span className="block font-medium text-ok">Agreed with the RamSpan team</span>
                {agreed.at && <span className="block text-[12px] text-muted">{shortDate(agreed.at)}</span>}
              </p>
            </div>
          ) : (
            <p className="mt-4 text-[13.5px] leading-snug text-muted">We confirm it with you on a call.</p>
          )}
          {agreed && own && own !== agreed.gain_pct && (
            <p className="mt-2 text-[12.5px] text-faint">You asked for +{own}%.</p>
          )}
          <p className="mt-4 border-t border-line pt-4 text-[13.5px] leading-relaxed text-muted">
            That is {lessTime(pct)} less GPU time for the same traffic. When an improvement reaches your target, we
            show it to you on your setup.
          </p>
          <Link href={savings} className={btn({ variant: "secondary", className: "mt-5" })}>
            See what it saves <ArrowRight size={16} />
          </Link>
        </>
      ) : (
        <>
          <p className="mt-2 text-[16px] font-semibold text-text">No target yet</p>
          <p className="mt-1.5 text-[14px] leading-relaxed text-muted">
            The extra capacity that would make this worth rolling out for you.{" "}
            {r.can_edit ? "Add it to your request, or settle it with us on a call." : "We settle it with you on a call."}
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            {r.can_edit && (
              <Link href={`/portal/requests/${r.id}/edit?step=goals`} className={btn({ variant: "secondary" })}>
                <PlusIcon size={15} />
                Add a target
              </Link>
            )}
            <Link href={savings} className={btn({ variant: r.can_edit ? "quiet" : "secondary" })}>
              Work out savings <ArrowRight size={16} />
            </Link>
          </div>
        </>
      )}
    </Panel>
  );
}

const NEXT: Record<string, { title: string; body: string; cta?: string }> = {
  submitted: {
    title: "We're on it",
    body: "The team reviews new requests and writes to you here. A call is the fastest way to share context.",
    cta: "Book a call",
  },
  in_review: {
    title: "Talk it through",
    body: "We're sizing a profile for your setup. A short call helps us match your traffic closely.",
    cta: "Book a call",
  },
  accepted: {
    title: "Your profile is being prepared",
    body: "We pin your setup and measure a tuned baseline. Miners start competing as soon as it's live.",
    cta: "Book a call",
  },
  live: {
    title: "Miners are competing",
    body: "Results above update as new champions are verified. You can deploy the current champion whenever you like.",
    cta: "Plan a rollout call",
  },
  improved: {
    title: "Roll out the faster engine",
    body: "A verified faster engine is ready. Book a call and we'll walk through the rollout with your team.",
    cta: "Book a rollout call",
  },
  deployed: {
    title: "Running on your GPUs",
    body: "The faster engine is serving your traffic. Newer champions appear here as they're verified.",
    cta: "Book a check-in",
  },
  declined: {
    title: "Something else in mind?",
    body: "Send a new request for another setup, or book a call to talk about what fits.",
    cta: "Book a call",
  },
  withdrawn: {
    title: "Ready when you are",
    body: "Send a new request whenever your setup or plans change.",
  },
};

function NextStep({ r, upcomingCall }: { r: RequestDetail; upcomingCall?: Booking }) {
  const n = NEXT[r.status];
  return (
    <Panel className="p-6" aria-labelledby="next-title">
      <p className="eyebrow">Next step</p>
      <h2 id="next-title" className="mt-3 text-[17px] font-semibold tracking-[-0.01em] text-text">
        {n.title}
      </h2>
      <p className="mt-1.5 text-[14px] leading-relaxed text-muted">{n.body}</p>
      <div className="mt-5 flex flex-wrap gap-2">
        {upcomingCall ? (
          <Link href="/portal/calls" className={btn({ variant: "secondary" })}>
            <CalendarIcon size={16} />
            Call booked · {shortDate(upcomingCall.starts_at)}
          </Link>
        ) : n.cta ? (
          <Link
            href={`/portal/calls/book?request=${r.id}`}
            className={btn({ variant: r.status === "improved" ? "primary" : "secondary" })}
          >
            <CalendarIcon size={16} />
            {n.cta}
          </Link>
        ) : null}
        {r.deploy && (
          <a href="#deploy" className={btn({ variant: r.status === "improved" ? "secondary" : "quiet" })}>
            Deploy steps
          </a>
        )}
        {isClosed(r.status) && (
          <Link href="/portal/requests/new" className={btn({ variant: "primary" })}>
            New request
          </Link>
        )}
      </div>
    </Panel>
  );
}

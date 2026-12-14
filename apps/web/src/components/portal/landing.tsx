import { btn } from "@/components/portal/button";
import {
  ArrowRight,
  ChevronDown,
  ChipIcon,
  EngineIcon,
  LayersIcon,
  RocketIcon,
  ShieldIcon,
  SparkIcon,
  WaveIcon,
} from "@/components/portal/icons";
import { ProofCard } from "@/components/portal/live-profile";
import { CONTAINER } from "@/components/portal/page";
import { pct, type ProfileLive } from "@/lib/portal-types";
import clsx from "clsx";
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";

const BOOK_HREF = `/portal/signup?next=${encodeURIComponent("/portal/calls/book")}`;

/** /portal for visitors: what the client service does, the live proof, and the two ways in. */
export function PortalLanding({ profile }: { profile: ProfileLive | null }) {
  return (
    <>
      <Hero profile={profile} />
      <HowItWorks />
      <WhatWeNeed />
      <Faq profile={profile} />
      <BookCall />
    </>
  );
}

function Hero({ profile }: { profile: ProfileLive | null }) {
  return (
    <section className="relative overflow-hidden border-b border-line">
      <div aria-hidden className="grid-paper pointer-events-none absolute inset-0" />
      <div aria-hidden className="glow glow-drift pointer-events-none absolute -right-40 -top-48 h-[720px] w-[720px]" />
      <div className={clsx(CONTAINER, "relative pb-16 pt-12 sm:pt-20 lg:pb-24 lg:pt-24")}>
        <div className="grid items-center gap-12 lg:grid-cols-[1.12fr_1fr] lg:gap-16">
          <div className="min-w-0">
            <p className="eyebrow rise">
              <span className="text-accent-ink">RamSpan</span> for inference teams
            </p>
            <h1 className="font-display text-balance rise rise-1 mt-5 text-[42px] leading-[1.03] text-text sm:text-[58px] lg:text-[60px]">
              Serve more requests on the GPUs <span className="display-accent accent-shine">you already run.</span>
            </h1>
            <p className="rise rise-2 mt-7 max-w-xl text-[17px] leading-[1.65] text-muted sm:text-[18px]">
              Tell us your GPU, model, engine and the shape of your traffic. Miners on the RamSpan subnet compete to
              make that exact setup serve more requests within the same latency rules, every gain is measured before it
              counts, and you deploy the winning engine on your own machines.
            </p>
            <div className="rise rise-3 mt-9 flex flex-wrap items-center gap-3">
              <Link href="/portal/signup" className={btn({ variant: "primary", size: "lg" })}>
                Create an account <ArrowRight size={17} />
              </Link>
              <Link
                href="/portal/signin"
                className={btn({ variant: "secondary", size: "lg", className: "bg-surface/70 backdrop-blur" })}
              >
                Sign in
              </Link>
            </div>
            <p className="rise rise-4 mt-6 text-[14px] text-muted">
              Prefer to talk first?{" "}
              <Link href={BOOK_HREF} className="link">
                Book a call with the team
              </Link>
            </p>
          </div>
          <div className="rise rise-2 min-w-0">{profile ? <ProofCard profile={profile} /> : <ProofPlaceholder />}</div>
        </div>
      </div>
    </section>
  );
}

function ProofPlaceholder() {
  return (
    <div className="rounded-[20px] border border-line bg-surface/90 p-8" style={{ boxShadow: "var(--shadow-lift)" }}>
      <p className="eyebrow">Live profile</p>
      <p className="font-display mt-4 text-[28px] leading-tight text-text">
        Every gain is measured on the GPU before it counts.
      </p>
      <p className="mt-3 text-[15px] leading-relaxed text-muted">
        The open profile&apos;s baseline and champion appear here as soon as the results service answers.
      </p>
    </div>
  );
}

function SectionHead({
  index,
  label,
  title,
  lede,
}: {
  index: string;
  label: string;
  title: ReactNode;
  lede?: ReactNode;
}) {
  return (
    <div className="reveal max-w-3xl">
      <p className="eyebrow">
        <span className="text-accent-ink">{index}</span> · {label}
      </p>
      <h2 className="font-display text-balance mt-5 text-[34px] leading-[1.06] text-text sm:text-[48px]">{title}</h2>
      {lede && <p className="mt-5 max-w-2xl text-[16.5px] leading-relaxed text-muted">{lede}</p>}
    </div>
  );
}

function HowItWorks() {
  const steps: { title: string; body: string; tag: string; icon: ReactNode }[] = [
    {
      title: "Tell us your setup",
      body: "Four short steps: your GPUs, model and engine, the shape of your traffic, and what you want to improve. If it matches a live profile, you see its results straight away.",
      tag: "Four short steps",
      icon: <LayersIcon size={20} />,
    },
    {
      title: "Miners compete on your profile",
      body: "We pin your setup as a profile with a tuned baseline. Miners submit engine changes, and each one is measured on the same GPU under the same latency rules. Only verified gains win.",
      tag: "Measured, then verified",
      icon: <SparkIcon size={20} />,
    },
    {
      title: "Deploy the faster engine",
      body: "When a faster engine is verified, you get a Dockerfile, the engine arguments and a run command. It keeps the OpenAI-compatible API, so your clients stay exactly as they are.",
      tag: "Your GPUs, your network",
      icon: <RocketIcon size={20} />,
    },
  ];
  return (
    <section className="border-b border-line bg-surface">
      <div className={clsx(CONTAINER, "py-20 sm:py-28")}>
        <SectionHead
          index="01"
          label="How it works"
          title={
            <>
              From your setup to a <span className="display-accent">faster engine.</span>
            </>
          }
          lede="Watch a client go from a new account to live results in under three minutes, then read the steps below."
        />
        <Walkthrough />
        <ol className="mt-14 grid gap-px overflow-hidden rounded-[var(--radius-card)] border border-line bg-line md:grid-cols-3">
          {steps.map((s, i) => (
            <li key={s.title} className="reveal flex flex-col bg-bg p-7 sm:p-8" style={{ "--i": i } as CSSProperties}>
              <div className="flex items-center justify-between">
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-accent-quiet text-accent-ink">
                  {s.icon}
                </span>
                <span className="font-mono text-[13px] text-faint">0{i + 1}</span>
              </div>
              <p className="mt-8 text-[19px] font-semibold tracking-[-0.01em] text-text">{s.title}</p>
              <p className="mt-2.5 flex-1 text-[15px] leading-relaxed text-muted">{s.body}</p>
              <span className="eyebrow mt-7 border-t border-line pt-4">{s.tag}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** A short silent walkthrough with on-screen captions; it loads only when the visitor presses play. */
function Walkthrough() {
  return (
    <figure className="reveal mt-12">
      <div
        className="overflow-hidden rounded-[var(--radius-card)] border border-line bg-bg"
        style={{ boxShadow: "var(--shadow-lift)" }}
      >
        <video
          className="block aspect-[8/5] w-full bg-bg"
          controls
          playsInline
          preload="none"
          poster="/videos/ramspan-client-walkthrough.jpg"
          aria-label="Client portal walkthrough: create an account, describe a setup, see live results and savings, book a call and follow progress"
        >
          <source src="/videos/ramspan-client-walkthrough.mp4" type="video/mp4" />
          <source src="/videos/ramspan-client-walkthrough.webm" type="video/webm" />
        </video>
      </div>
      <figcaption className="mt-4 text-[14px] leading-relaxed text-muted">
        <span className="font-medium text-text">Walkthrough · 2 min 46 s.</span> Create an account, describe your setup,
        see live results and what your target saves, book a call, then follow progress and deploy steps.
      </figcaption>
    </figure>
  );
}

function WhatWeNeed() {
  const items: { title: string; body: string; example: string; icon: ReactNode }[] = [
    {
      title: "GPU",
      body: "The GPU model and how many serve this model.",
      example: "8 × H100 SXM",
      icon: <ChipIcon size={20} />,
    },
    {
      title: "Model",
      body: "The model id and its quantization.",
      example: "Qwen/Qwen3.8-27B-FP8 · FP8",
      icon: <LayersIcon size={20} />,
    },
    {
      title: "Engine",
      body: "The serving engine and its version.",
      example: "vLLM 0.34.0",
      icon: <EngineIcon size={20} />,
    },
    {
      title: "Traffic shape",
      body: "Typical prompt and answer lengths, your peak rate, and whether conversations have several turns.",
      example: "2,000 in · 300 out · 40 req/s",
      icon: <WaveIcon size={20} />,
    },
  ];
  return (
    <section className="border-b border-line">
      <div className={clsx(CONTAINER, "grid gap-12 py-20 sm:py-28 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16")}>
        <div>
          <SectionHead
            index="02"
            label="What we need from you"
            title={
              <>
                The shape of your serving, <span className="display-accent">not its content.</span>
              </>
            }
            lede="A profile needs four things, all of which you already know. Each takes a few clicks in the request form."
          />
          <div className="reveal mt-10 flex gap-4 rounded-[var(--radius-card)] border border-ok/25 bg-ok-quiet p-6">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface text-ok">
              <ShieldIcon size={20} />
            </span>
            <div>
              <p className="text-[15.5px] font-semibold text-text">Your prompts and data stay with you</p>
              <p className="mt-1.5 text-[14.5px] leading-relaxed text-muted">
                Lengths and rates are all a profile needs. Miners and measurements work on RamSpan&apos;s own workloads,
                and the faster engine runs on your GPUs, inside your network.
              </p>
            </div>
          </div>
        </div>
        <ul className="grid content-start gap-4 sm:grid-cols-2">
          {items.map((it, i) => (
            <li
              key={it.title}
              className="reveal flex flex-col rounded-[var(--radius-card)] border border-line bg-surface p-6"
              style={{ boxShadow: "var(--shadow)", "--i": i } as CSSProperties}
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-[12px] border border-line bg-bg text-text">
                {it.icon}
              </span>
              <p className="mt-5 text-[17px] font-semibold text-text">{it.title}</p>
              <p className="mt-1.5 flex-1 text-[14.5px] leading-relaxed text-muted">{it.body}</p>
              <p className="num mt-5 rounded-[8px] bg-surface-2 px-3 py-2 font-mono text-[12.5px] text-text">
                {it.example}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Faq({ profile }: { profile: ProfileLive | null }) {
  const qa: [string, ReactNode][] = [
    [
      "How is pricing set?",
      "Terms are agreed on a call, once we understand your setup, your traffic and what you want to improve. Book one whenever it suits you.",
    ],
    [
      "What happens to our data?",
      "It stays with you. RamSpan works from the shape of your traffic: prompt and answer lengths, request rates and turns. The faster engine runs on your own GPUs, inside your own network.",
    ],
    [
      "How soon do we see a first result?",
      profile ? (
        <>
          If your setup matches a live profile, you see its measured results the moment you send your request: today
          that profile serves {pct(profile.gain_pct)} more requests per GPU than its tuned baseline. For a new setup, we
          agree the timeline on a call: we pin a profile, measure a tuned baseline, and miners start competing.
        </>
      ) : (
        "If your setup matches a live profile, you see its measured results the moment you send your request. For a new setup, we agree the timeline on a call: we pin a profile, measure a tuned baseline, and miners start competing."
      ),
    ],
    [
      "Which setups are supported?",
      <>
        Requests can name any NVIDIA GPU, open-weight model and serving engine (vLLM, SGLang, TensorRT-LLM, TGI or your
        own). {profile ? <>The live profile today runs {profile.title}. </> : null}
        New profiles are added for the setups clients bring; send yours and we&apos;ll tell you how it fits.
      </>,
    ],
    [
      "Do we need to change our serving stack?",
      "The faster engine is the same engine version with a verified patch, started with the arguments you see in the portal. It keeps the OpenAI-compatible API, so clients, gateways and load balancers stay as they are.",
    ],
  ];
  return (
    <section className="border-b border-line bg-surface">
      <div className={clsx(CONTAINER, "grid gap-12 py-20 sm:py-28 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16")}>
        <SectionHead
          index="03"
          label="Questions"
          title={
            <>
              What teams ask <span className="display-accent">first.</span>
            </>
          }
          lede={
            <>
              Something else on your mind?{" "}
              <Link href={BOOK_HREF} className="link">
                Ask us on a call
              </Link>
              .
            </>
          }
        />
        <div className="reveal divide-y divide-line border-y border-line">
          {qa.map(([q, a]) => (
            <details key={q} className="group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-6 rounded-none py-5 text-[17px] font-medium text-text transition-colors hover:text-accent-ink [&::-webkit-details-marker]:hidden">
                {q}
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line text-muted transition-transform duration-200 group-open:rotate-180">
                  <ChevronDown size={16} />
                </span>
              </summary>
              <div className="max-w-2xl pb-6 pr-12 text-[15.5px] leading-relaxed text-muted">{a}</div>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

function BookCall() {
  return (
    <section className="relative overflow-hidden bg-band text-on-band">
      <div
        aria-hidden
        className="glow pointer-events-none absolute -bottom-60 left-1/2 h-[640px] w-[900px] -translate-x-1/2"
      />
      <div className={clsx(CONTAINER, "reveal relative py-24 text-center sm:py-28")}>
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-on-band/60">Talk to the team</p>
        <h2 className="font-display text-balance mx-auto mt-6 max-w-3xl text-[40px] leading-[1.04] sm:text-[60px]">
          Rather talk it <span className="display-accent">through first?</span>
        </h2>
        <p className="mx-auto mt-6 max-w-xl text-[17px] leading-relaxed text-on-band/70">
          Pick a time that suits you. We&apos;ll go through your setup, your traffic and what a faster engine means for
          your fleet.
        </p>
        <div className="mt-10 flex flex-wrap justify-center gap-3">
          <Link href={BOOK_HREF} className={btn({ variant: "primary", size: "lg" })}>
            Book a call <ArrowRight size={17} />
          </Link>
          <Link href="/portal/signup" className={btn({ variant: "ghost-band", size: "lg" })}>
            Create an account
          </Link>
        </div>
      </div>
    </section>
  );
}

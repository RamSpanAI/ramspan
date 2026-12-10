"use client";

import { btn } from "@/components/portal/button";
import { Field, inputBorder, inputClass } from "@/components/portal/form";
import {
  ArrowRight,
  CalendarIcon,
  CheckIcon,
  ChevronDown,
  CopyIcon,
  MinusIcon,
  PlusIcon,
  SparkIcon,
} from "@/components/portal/icons";
import { CapacityBars } from "@/components/portal/live-profile";
import { useToast } from "@/components/portal/toast";
import {
  CURRENCIES,
  EMPTY_INPUT,
  HOURS_24_7,
  MAX_GPUS,
  QUERY_KEYS,
  currencySign,
  decimalMark,
  differences,
  estimate,
  fromQuery,
  hasSetup,
  hoursFor,
  matchSetup,
  measuredGain,
  money,
  numbers,
  parseWhole,
  percent,
  problems,
  quantity,
  requestHref,
  toQuery,
  unitPrice,
  type Currency,
  type Estimate,
  type EstimateInput,
  type Match,
  type Part,
} from "@/lib/estimate";
import { labelOf, pct, shortDate, type Options, type ProfileLive } from "@/lib/portal-types";
import clsx from "clsx";
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

const STORE_KEY = "rs-portal-estimate-v1";
const HOUR_PRESETS: [string, number][] = [
  ["24/7", HOURS_24_7],
  ["16 h a day", hoursFor(16)],
  ["8 h a day", hoursFor(8)],
];

const noop = () => () => {};

/** The last estimate in this browser, read through the same checks as the address. */
function readStored(): Partial<EstimateInput> | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? fromQuery(new URLSearchParams(raw)) : null;
  } catch {
    return null;
  }
}

/** The address wins for the setup; the client's own price, currency and hours carry over from this browser. */
function starting(initial: Partial<EstimateInput>): EstimateInput {
  const stored = readStored();
  if (hasSetup(initial)) {
    const own = stored ? { price: stored.price, currency: stored.currency, hours: stored.hours } : {};
    const kept = Object.fromEntries(Object.entries(own).filter(([, v]) => v !== undefined));
    return { ...EMPTY_INPUT, ...kept, ...initial };
  }
  return { ...EMPTY_INPUT, ...(stored ?? {}), ...initial };
}

const short = (label: string) => label.replace(/\s*\d+\s*GB$/i, "");

/** Renders a quiet placeholder on the server and during hydration, then the calculator with this browser's values. */
export function SavingsEstimate(props: { options: Options; initial: Partial<EstimateInput> }) {
  const ready = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
  if (!ready)
    return (
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:gap-8" aria-hidden>
        <div className="skeleton h-[620px] rounded-[var(--radius-card)]" />
        <div className="skeleton hidden h-[520px] rounded-[var(--radius-card)] lg:block" />
      </div>
    );
  return <Calculator {...props} />;
}

function Calculator({ options, initial }: { options: Options; initial: Partial<EstimateInput> }) {
  const [input, setInput] = useState<EstimateInput>(() => starting(initial));
  const [blurred, setBlurred] = useState<Partial<Record<keyof EstimateInput, boolean>>>({});
  const decimal = useMemo(() => decimalMark(typeof navigator === "undefined" ? undefined : navigator.language), []);
  const priceRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  // keep the estimate in this browser and in the address, so it survives a reload and can be shared
  useEffect(() => {
    const t = setTimeout(() => {
      const query = toQuery(input, decimal);
      try {
        if (query) localStorage.setItem(STORE_KEY, query.slice(1));
        else localStorage.removeItem(STORE_KEY);
      } catch {
        /* private mode: the address still holds it */
      }
      const here = new URL(window.location.href);
      const next = new URLSearchParams(query);
      here.searchParams.forEach((v, k) => {
        if (!QUERY_KEYS.includes(k)) next.append(k, v);
      });
      const s = next.toString();
      const url = `${here.pathname}${s ? `?${s}` : ""}`;
      if (url !== `${here.pathname}${here.search}`) window.history.replaceState(null, "", url);
    }, 250);
    return () => clearTimeout(t);
  }, [input, decimal]);

  const set = <K extends keyof EstimateInput>(k: K, v: EstimateInput[K]) => setInput((x) => ({ ...x, [k]: v }));
  const blur = (k: keyof EstimateInput) => setBlurred((b) => (b[k] ? b : { ...b, [k]: true }));

  const found = problems(input, decimal);
  // empty boxes are flagged once the person leaves them; anything typed is checked at once
  const shown = (k: keyof typeof found) => (found[k] && (blurred[k] || input[k].trim() !== "") ? found[k] : undefined);

  const match = matchSetup(input, options.open_profiles);
  const nums = numbers(input, decimal);
  const est = match.kind === "measured" && nums ? estimate({ gain: match.gain, ...nums }) : null;
  const measured = options.open_profiles.filter((p) => measuredGain(p) !== null);

  const pickProfile = (p: ProfileLive) => {
    if (!p.match) return;
    const { gpu, model, engine } = p.match;
    setInput((x) => ({
      ...x,
      gpu: gpu ?? x.gpu,
      gpuOther: "",
      model,
      engine: engine ?? x.engine,
      engineOther: "",
    }));
  };

  const empty = toQuery(input, decimal) === "";

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:gap-8">
      <section
        aria-labelledby="estimate-setup"
        className="rise rise-1 min-w-0 rounded-[var(--radius-card)] border border-line bg-surface"
        style={{ boxShadow: "var(--shadow)" }}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-5 sm:px-7">
          <div className="min-w-0">
            <h2 id="estimate-setup" className="text-[16px] font-semibold tracking-[-0.01em] text-text">
              Your setup
            </h2>
            <p className="mt-0.5 text-[13.5px] leading-snug text-muted">The GPUs, model and engine you serve with.</p>
          </div>
          {!empty && (
            <button
              type="button"
              onClick={() => {
                setInput(EMPTY_INPUT);
                setBlurred({});
              }}
              className={btn({ variant: "quiet", size: "sm", className: "-mr-2 shrink-0" })}
            >
              Clear
            </button>
          )}
        </div>

        <div className="space-y-7 px-6 py-6 sm:px-7">
          <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_auto]">
            <Field label="GPU">
              {(a11y) => (
                <div className="relative">
                  <select
                    {...a11y}
                    name="gpu"
                    value={input.gpu}
                    onChange={(e) => set("gpu", e.target.value)}
                    className={clsx(inputClass, inputBorder(), "cursor-pointer appearance-none pr-10", !input.gpu && "text-faint")}
                  >
                    <option value="" disabled>
                      Choose a GPU
                    </option>
                    {options.gpus.map((g) => (
                      <option key={g.id} value={g.id} className="text-text">
                        {g.id === "other" ? "Other GPU" : g.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    size={16}
                    className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-muted"
                  />
                </div>
              )}
            </Field>
            <Field label="How many" error={shown("count")}>
              {(a11y) => (
                <Stepper
                  a11y={a11y}
                  value={input.count}
                  onChange={(v) => set("count", v)}
                  onBlur={() => blur("count")}
                  invalid={Boolean(shown("count"))}
                />
              )}
            </Field>
          </div>
          {input.gpu === "other" && (
            <Field label="Which GPU?" error={shown("gpuOther")}>
              {(a11y) => (
                <input
                  {...a11y}
                  name="gpu_name"
                  value={input.gpuOther}
                  onChange={(e) => set("gpuOther", e.target.value)}
                  onBlur={() => blur("gpuOther")}
                  placeholder="e.g. RTX 4090 24GB"
                  autoComplete="off"
                  className={clsx(inputClass, inputBorder(shown("gpuOther")))}
                />
              )}
            </Field>
          )}

          <div>
            <Field
              label="Model"
              error={shown("model")}
              hint="The Hugging Face id, or the last part of it."
            >
              {(a11y) => (
                <input
                  {...a11y}
                  name="model"
                  value={input.model}
                  onChange={(e) => set("model", e.target.value)}
                  onBlur={() => blur("model")}
                  placeholder="e.g. Qwen/Qwen3.8-27B-FP8"
                  spellCheck={false}
                  autoCapitalize="none"
                  autoComplete="off"
                  className={clsx(inputClass, inputBorder(shown("model")), "font-mono text-[14px]")}
                />
              )}
            </Field>
            {measured.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-2" aria-label="Measured models">
                {[...new Set(measured.map((p) => p.match?.model ?? p.model))].map((m) => {
                  const on = input.model.trim().toLowerCase() === m.toLowerCase();
                  return (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={on}
                      onClick={() => set("model", m)}
                      className={clsx(
                        "inline-flex h-8 max-w-full items-center gap-2 rounded-full border px-3 font-mono text-[12px] transition-colors",
                        on
                          ? "border-accent bg-accent-quiet text-accent-ink"
                          : "border-line bg-surface-2/60 text-muted hover:border-line-strong hover:text-text",
                      )}
                    >
                      <span aria-hidden className="live-dot text-ok" />
                      <span className="truncate">{m}</span>
                      <span className="font-sans text-[11px] font-medium text-ok">Measured</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <fieldset className="min-w-0">
            <legend className="mb-2.5 text-[14px] font-medium text-text">Serving engine</legend>
            <div className="flex flex-wrap gap-2">
              {options.engines.map((e) => (
                <Chip key={e.id} checked={input.engine === e.id} onChange={() => set("engine", e.id)}>
                  {e.label}
                </Chip>
              ))}
            </div>
          </fieldset>
          {input.engine === "other" && (
            <Field label="Which engine?" error={shown("engineOther")}>
              {(a11y) => (
                <input
                  {...a11y}
                  name="engine_name"
                  value={input.engineOther}
                  onChange={(e) => set("engineOther", e.target.value)}
                  onBlur={() => blur("engineOther")}
                  placeholder="e.g. LMDeploy"
                  autoComplete="off"
                  className={clsx(inputClass, inputBorder(shown("engineOther")))}
                />
              )}
            </Field>
          )}
        </div>

        <div className="space-y-6 border-t border-line px-6 py-6 sm:px-7">
          <div>
            <h3 className="text-[15px] font-semibold text-text">Your cost</h3>
            <p className="mt-0.5 text-[13.5px] leading-snug text-muted">
              Your own price. It stays in this browser and in this page&apos;s link.
            </p>
          </div>
          <Field
            label="Price per GPU-hour"
            optional
            error={shown("price")}
            hint="Your cloud rate, or what one GPU costs you per hour to own and run."
          >
            {(a11y) => (
              <div
                className={clsx(
                  "flex h-11 items-stretch overflow-hidden rounded-[var(--radius-sm)] border bg-surface transition-[border-color,box-shadow] duration-150 focus-within:border-accent focus-within:shadow-[0_0_0_3px_var(--accent-quiet)] hover:border-text/35",
                  inputBorder(shown("price")),
                )}
              >
                <div className="relative shrink-0 border-r border-line bg-surface-2/60">
                  <select
                    aria-label="Currency"
                    name="currency"
                    value={input.currency}
                    onChange={(e) => set("currency", e.target.value as Currency)}
                    className="h-full cursor-pointer appearance-none bg-transparent pl-3 pr-7 font-mono text-[13px] text-text focus:outline-none focus-visible:shadow-none"
                  >
                    {CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    size={13}
                    className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-muted"
                  />
                </div>
                <span aria-hidden className="flex items-center pl-3 font-mono text-[15px] text-muted">
                  {currencySign(input.currency)}
                </span>
                <input
                  {...a11y}
                  ref={priceRef}
                  name="price"
                  inputMode="decimal"
                  autoComplete="off"
                  value={input.price}
                  onChange={(e) => set("price", e.target.value.slice(0, 24))}
                  onBlur={() => blur("price")}
                  placeholder="0.00"
                  className="num min-w-0 flex-1 bg-transparent px-1.5 font-mono text-[15px] text-text placeholder:text-faint focus:outline-none focus-visible:shadow-none"
                />
                <span className="hidden items-center pr-3.5 text-[13px] text-faint min-[400px]:flex">per GPU-hour</span>
              </div>
            )}
          </Field>
          <Field
            label="Hours a month"
            error={shown("hours")}
            hint="How long these GPUs serve each month."
          >
            {(a11y) => (
              <>
                <div className="relative">
                  <input
                    {...a11y}
                    name="hours"
                    inputMode="numeric"
                    value={input.hours}
                    onChange={(e) => set("hours", e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
                    onBlur={() => blur("hours")}
                    className={clsx(inputClass, inputBorder(shown("hours")), "num pr-16 font-mono")}
                  />
                  <span className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-[13px] text-faint">
                    hours
                  </span>
                </div>
                <div
                  role="group"
                  aria-label="Common schedules"
                  className="mt-2.5 inline-flex max-w-full flex-wrap rounded-[var(--radius-sm)] border border-line bg-surface-2/60 p-1"
                >
                  {HOUR_PRESETS.map(([name, n]) => {
                    const on = parseWhole(input.hours) === n;
                    return (
                      <button
                        key={name}
                        type="button"
                        aria-pressed={on}
                        onClick={() => set("hours", String(n))}
                        className={clsx(
                          "rounded-[7px] px-3 py-1.5 text-[12.5px] transition-colors",
                          on ? "bg-surface font-medium text-text shadow-[var(--shadow)]" : "text-muted hover:text-text",
                        )}
                      >
                        {name} <span className="num font-mono text-[11.5px] text-faint">{n}</span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </Field>
        </div>

        {match.kind !== "incomplete" && (
          <button
            type="button"
            onClick={() => resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
            className="flex w-full items-center justify-between gap-3 rounded-b-[var(--radius-card)] border-t border-line bg-surface-2/60 px-6 py-4 text-left text-[14px] lg:hidden"
          >
            <span className="min-w-0 text-text">
              {est ? (
                <>
                  <span className="font-semibold text-accent-ink">{pct(est.gain * 100)}</span>
                  <span className="text-faint"> · </span>
                  {est.savingMonth !== null ? (
                    <>
                      <span className="font-semibold">{money(est.savingMonth, input.currency)}</span> saved a month
                    </>
                  ) : (
                    <>
                      <span className="font-semibold">{quantity(est.gpuHoursSaved)}</span> GPU-hours saved a month
                    </>
                  )}
                </>
              ) : match.kind === "unmeasured" ? (
                "We'll measure this setup"
              ) : match.kind === "competing" ? (
                "Miners are competing on this setup"
              ) : (
                "Your estimate"
              )}
            </span>
            <span className="flex shrink-0 items-center gap-1 text-[13px] font-medium text-muted">
              See below <ChevronDown size={15} />
            </span>
          </button>
        )}
      </section>

      <div ref={resultRef} className="rise rise-2 min-w-0 scroll-mt-24 lg:sticky lg:top-24">
        <Result
          match={match}
          est={est}
          input={input}
          options={options}
          measured={measured}
          decimal={decimal}
          blocked={match.kind === "measured" && !nums}
          onUseProfile={pickProfile}
          onAddPrice={() => priceRef.current?.focus()}
        />
      </div>
    </div>
  );
}

/* ── Inputs ──────────────────────────────────────────────────────────────────────────────────────── */

function Stepper({
  a11y,
  value,
  onChange,
  onBlur,
  invalid,
}: {
  a11y: { id: string; "aria-describedby"?: string; "aria-invalid"?: boolean };
  value: string;
  onChange: (v: string) => void;
  onBlur: () => void;
  invalid: boolean;
}) {
  const n = parseWhole(value) ?? 0;
  const bump = (d: number) => onChange(String(Math.min(MAX_GPUS, Math.max(1, (Number.isFinite(n) ? n : 0) + d))));
  return (
    <div
      className={clsx(
        "flex h-11 w-full items-stretch overflow-hidden rounded-[var(--radius-sm)] border bg-surface sm:w-fit",
        inputBorder(invalid),
      )}
    >
      <button
        type="button"
        onClick={() => bump(-1)}
        disabled={n <= 1}
        aria-label="One fewer GPU"
        className="inline-flex w-11 shrink-0 items-center justify-center text-muted transition-colors hover:bg-surface-2 hover:text-text disabled:opacity-40"
      >
        <MinusIcon size={16} />
      </button>
      <input
        {...a11y}
        inputMode="numeric"
        name="gpus"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, "").slice(0, 7))}
        onBlur={onBlur}
        className="num min-w-0 flex-1 border-x border-line bg-surface text-center font-mono text-[16px] text-text focus:outline-none sm:w-24 sm:flex-none"
      />
      <button
        type="button"
        onClick={() => bump(1)}
        disabled={n >= MAX_GPUS}
        aria-label="One more GPU"
        className="inline-flex w-11 shrink-0 items-center justify-center text-muted transition-colors hover:bg-surface-2 hover:text-text disabled:opacity-40"
      >
        <PlusIcon size={16} />
      </button>
    </div>
  );
}

function Chip({ checked, onChange, children }: { checked: boolean; onChange: () => void; children: ReactNode }) {
  return (
    <label
      className={clsx(
        "inline-flex h-10 cursor-pointer items-center gap-2 rounded-full border px-4 text-[14px] transition-colors has-[:focus-visible]:shadow-[var(--focus)]",
        checked
          ? "border-accent bg-accent text-on-accent"
          : "border-line-strong bg-surface text-text hover:border-text/35 hover:bg-surface-2",
      )}
    >
      <input type="radio" name="engine" checked={checked} onChange={onChange} className="sr-only" />
      {checked && <CheckIcon size={14} />}
      {children}
    </label>
  );
}

/* ── The result ──────────────────────────────────────────────────────────────────────────────────── */

function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <section
      aria-labelledby="estimate-result"
      className={clsx("overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface", className)}
      style={{ boxShadow: "var(--shadow-lift)" }}
    >
      {children}
    </section>
  );
}

function setupLine(input: EstimateInput, options: Options): string {
  const gpu = input.gpu === "other" ? input.gpuOther.trim() : short(labelOf(options.gpus, input.gpu));
  const engine = input.engine === "other" ? input.engineOther.trim() : labelOf(options.engines, input.engine);
  const n = parseWhole(input.count);
  const count = n && Number.isFinite(n) ? `${n.toLocaleString("en-US")} × ` : "";
  // a no-break space keeps each dot with the part before it when the line wraps
  return `${count}${gpu}\u00a0· ${input.model.trim()}\u00a0· ${engine}`;
}

function Result({
  match,
  est,
  input,
  options,
  measured,
  decimal,
  blocked,
  onUseProfile,
  onAddPrice,
}: {
  match: Match;
  est: Estimate | null;
  input: EstimateInput;
  options: Options;
  measured: ProfileLive[];
  decimal: "." | ",";
  blocked: boolean;
  onUseProfile: (p: ProfileLive) => void;
  onAddPrice: () => void;
}) {
  if (match.kind === "measured")
    return (
      <Measured
        profile={match.profile}
        gain={match.gain}
        est={est}
        input={input}
        options={options}
        blocked={blocked}
        onAddPrice={onAddPrice}
      />
    );
  if (match.kind === "competing") return <Competing profile={match.profile} input={input} options={options} />;
  if (match.kind === "unmeasured")
    return (
      <Unmeasured input={input} options={options} measured={measured} decimal={decimal} onUseProfile={onUseProfile} />
    );
  return <Waiting input={input} measured={measured} onUseProfile={onUseProfile} />;
}

function CopyLink() {
  const toast = useToast();
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(window.location.href);
          toast("Link copied. It opens this estimate with your numbers.");
        } catch {
          toast("Copy the address from your browser to share this estimate.");
        }
      }}
      className={btn({ variant: "quiet", size: "sm", className: "-mr-2 shrink-0" })}
    >
      <CopyIcon size={14} />
      Copy link
    </button>
  );
}

function Stat({
  value,
  label,
  size = "md",
  tone = "text",
  muted,
}: {
  value: ReactNode;
  label: ReactNode;
  size?: "lg" | "md";
  tone?: "accent" | "text";
  muted?: boolean;
}) {
  return (
    <div className="min-w-0">
      <p
        className={clsx(
          "num font-display break-words leading-none",
          size === "lg" ? "text-[56px] sm:text-[64px]" : "text-[34px] sm:text-[40px]",
          muted ? "text-faint" : tone === "accent" ? "text-accent-ink" : "text-text",
        )}
      >
        {value}
      </p>
      <p className="mt-2 text-[13.5px] leading-snug text-muted">{label}</p>
    </div>
  );
}

function Measured({
  profile,
  gain,
  est,
  input,
  options,
  blocked,
  onAddPrice,
}: {
  profile: ProfileLive;
  gain: number;
  est: Estimate | null;
  input: EstimateInput;
  options: Options;
  blocked: boolean;
  onAddPrice: () => void;
}) {
  const cur = input.currency;
  const gpu = input.gpu === "other" ? input.gpuOther.trim() : short(labelOf(options.gpus, input.gpu));
  const g = pct(gain * 100);
  const factor = (1 + gain).toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
  const saving = est && est.savingMonth !== null ? { month: est.savingMonth, year: est.savingYear } : null;
  const hasPrice = saving !== null;
  return (
    <Card>
      <div className="relative border-b border-line px-6 py-5 sm:px-7">
        <div aria-hidden className="glow pointer-events-none absolute -right-24 -top-32 h-[300px] w-[300px]" />
        <div className="relative flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-2 rounded-full border border-ok/30 bg-ok-quiet px-2.5 py-[3px] text-[12px] font-medium text-ok">
              <span aria-hidden className="live-dot" />
              Measured setup
            </p>
            <h2 id="estimate-result" className="mt-3 text-[15px] font-semibold leading-snug tracking-[-0.01em] text-text">
              Your estimate for {setupLine(input, options)}
            </h2>
          </div>
          <CopyLink />
        </div>
      </div>

      <div className="relative px-6 py-7 sm:px-7">
        <Stat
          size="lg"
          tone="accent"
          value={g}
          label={
            <>
              more capacity on each GPU
              <span className="block text-faint">requests served per second, within the same latency limits</span>
            </>
          }
        />
        <div className="mt-7 grid grid-cols-2 gap-x-6 gap-y-6 border-t border-line pt-6">
          {hasPrice ? (
            <>
              <Stat value={money(saving.month, cur)} label="saved a month" />
              <Stat value={money(saving.year, cur)} label="saved a year" />
            </>
          ) : (
            <>
              <Stat
                muted={!est}
                value={est ? quantity(est.gpuHoursSaved) : "—"}
                label={est || !input.price.trim() ? "GPU-hours saved a month" : "saved a month"}
              />
              <Stat
                muted={!est}
                value={est ? quantity(est.gpuHoursSaved * 12) : "—"}
                label={est || !input.price.trim() ? "GPU-hours saved a year" : "saved a year"}
              />
            </>
          )}
        </div>
        {blocked ? (
          <p className="mt-6 rounded-[var(--radius-sm)] bg-surface-2 px-4 py-3 text-[13.5px] leading-relaxed text-muted">
            Fix the highlighted field to see your numbers.
          </p>
        ) : (
          !hasPrice && (
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-sm)] bg-accent-quiet/60 px-4 py-3">
              <p className="text-[13.5px] leading-snug text-text">Add your price per GPU-hour to see this in money.</p>
              <button type="button" onClick={onAddPrice} className={btn({ variant: "secondary", size: "sm" })}>
                Add your price
              </button>
            </div>
          )
        )}
      </div>

      {est && (
        <div className="border-t border-line px-6 py-6 sm:px-7">
          <p className="text-[14.5px] leading-relaxed text-text">
            On one {gpu} with this model and engine, the champion engine serves{" "}
            <strong className="font-semibold">{g.replace("+", "")} more requests per second</strong> than the tuned
            baseline, within the same latency limits and quality checks. Your traffic then needs{" "}
            <strong className="font-semibold">{percent(est.share)} less GPU time</strong>, or your{" "}
            {quantity(est.gpus)} GPU{est.gpus === 1 ? "" : "s"} serve {g.replace("+", "")} more requests.
          </p>
          <h3 className="mt-6 text-[13px] font-medium text-muted">How it adds up</h3>
          <dl className="mt-2 divide-y divide-line rounded-[var(--radius-sm)] border border-line">
            {hasPrice ? (
              <Row
                label="Your GPU cost today"
                detail={`${quantity(est.gpus)} GPU${est.gpus === 1 ? "" : "s"} × ${unitPrice(est.price, cur)} × ${quantity(est.hours)} h`}
                value={money(est.costMonth, cur)}
                unit="a month"
              />
            ) : (
              <Row
                label="Your GPU time today"
                detail={`${quantity(est.gpus)} GPU${est.gpus === 1 ? "" : "s"} × ${quantity(est.hours)} h`}
                value={quantity(est.gpuHours)}
                unit="GPU-hours a month"
              />
            )}
            <Row
              label="The same traffic, faster engine"
              detail={`${quantity(est.gpus)} ÷ ${factor}`}
              value={quantity(est.gpusNeeded, 2)}
              unit="GPUs' worth of time"
            />
            <Row
              label="You save"
              detail={
                hasPrice
                  ? `${percent(est.share)} of your cost · ${quantity(est.gpuHoursSaved)} GPU-hours`
                  : `${percent(est.share)} of your GPU time`
              }
              value={hasPrice ? money(est.savingMonth, cur) : quantity(est.gpuHoursSaved)}
              unit={hasPrice ? "a month" : "GPU-hours a month"}
              strong
            />
          </dl>
          <p className="mt-3 text-[12.5px] leading-relaxed text-faint">
            Assumes your traffic is like the traffic we measure on, multi-turn conversations of mixed length, and a
            fleet sized to your traffic.
          </p>
        </div>
      )}

      <Basis profile={profile} />

      <div className="flex flex-wrap items-center gap-2 border-t border-line px-6 py-4 sm:px-7">
        <Link href="/portal/calls/book" className={btn({ variant: "primary" })}>
          <CalendarIcon size={16} />
          Plan a rollout call
        </Link>
        <Link href="/docs/rules" className={btn({ variant: "quiet" })}>
          How it&apos;s measured
        </Link>
      </div>
    </Card>
  );
}

function Row({
  label,
  detail,
  value,
  unit,
  strong,
}: {
  label: string;
  detail: string;
  value: string;
  unit: string;
  strong?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3">
      <dt className="min-w-0">
        <span className={clsx("block text-[13.5px] text-text", strong && "font-semibold")}>{label}</span>
        <span className="num mt-0.5 block font-mono text-[12px] text-muted">{detail}</span>
      </dt>
      <dd className="whitespace-nowrap text-[13px] text-muted">
        <span
          className={clsx(
            "num font-mono text-[14px]",
            strong ? "font-semibold text-accent-ink" : "font-medium text-text",
          )}
        >
          {value}
        </span>{" "}
        {unit}
      </dd>
    </div>
  );
}

/** Where the number comes from: the measured profile, its two capacities and the champion. */
function Basis({ profile }: { profile: ProfileLive }) {
  return (
    <div className="border-t border-line bg-surface-2/40 px-6 py-6 sm:px-7">
      <p className="eyebrow">Basis</p>
      <p className="mt-2 text-[14px] leading-snug text-text">
        Based on our measured result for <span className="font-semibold">{profile.title}</span>
      </p>
      <div className="mt-4">
        <CapacityBars profile={profile} />
      </div>
      <p className="mt-4 text-[12.5px] leading-relaxed text-muted">
        Requests per second on one GPU within the profile&apos;s latency limits: the tuned baseline against the current
        champion{profile.champion_version !== null ? `, v${profile.champion_version}` : ""}
        {profile.champion_since ? ` since ${shortDate(profile.champion_since)}` : ""}.
      </p>
    </div>
  );
}

function Competing({ profile, input, options }: { profile: ProfileLive; input: EstimateInput; options: Options }) {
  return (
    <Card>
      <div className="px-6 py-7 sm:px-7">
        <p className="inline-flex items-center gap-2 rounded-full bg-accent-quiet px-2.5 py-[3px] text-[12px] font-medium text-accent-ink">
          <span aria-hidden className="live-dot" />
          Live profile
        </p>
        <h2 id="estimate-result" className="font-display mt-4 text-[28px] leading-tight text-text">
          Miners are competing on this setup
        </h2>
        <p className="mt-3 text-[14.5px] leading-relaxed text-muted">
          {setupLine(input, options)} matches our live profile for {profile.title}. Your estimate appears here as soon
          as its first faster engine is verified.
        </p>
        <div className="mt-6 flex flex-wrap gap-2">
          <Link href={requestHref(input)} className={btn({ variant: "primary" })}>
            Follow it as a request <ArrowRight size={16} />
          </Link>
          <Link href="/portal/calls/book" className={btn({ variant: "secondary" })}>
            <CalendarIcon size={16} />
            Book a call
          </Link>
        </div>
      </div>
    </Card>
  );
}

const PART_LABEL: Record<Part, string> = { gpu: "GPU", model: "model", engine: "engine" };

function listParts(parts: Part[]): string {
  const words = parts.map((p) => PART_LABEL[p]);
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

function Unmeasured({
  input,
  options,
  measured,
  decimal,
  onUseProfile,
}: {
  input: EstimateInput;
  options: Options;
  measured: ProfileLive[];
  decimal: "." | ",";
  onUseProfile: (p: ProfileLive) => void;
}) {
  const nums = numbers(input, decimal);
  const cost = nums && nums.price !== null ? nums.gpus * nums.hours * nums.price : null;
  const steps: [string, string][] = [
    ["Send this setup", "One click: your GPUs, model and engine are filled in."],
    ["We measure it", "A tuned baseline on your GPU type, then miners compete to beat it."],
    ["See your savings", "From the measured gain, at your own price."],
  ];
  return (
    <Card>
      <div className="relative px-6 py-7 sm:px-7">
        <div aria-hidden className="grid-paper pointer-events-none absolute inset-0 opacity-70" />
        <div className="relative">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-accent-quiet text-accent-ink">
            <SparkIcon size={18} />
          </span>
          <h2 id="estimate-result" className="font-display mt-4 text-[28px] leading-tight text-text sm:text-[32px]">
            We&apos;ll measure this setup
          </h2>
          <p className="mt-3 text-[14.5px] leading-relaxed text-muted">
            <span className="font-medium text-text">{setupLine(input, options)}</span> is new to us. Send it as a
            request: we pin a profile for it, measure its tuned baseline, and miners compete to make it faster. Your
            estimate fills in here from that measured gain.
          </p>
          <ol className="mt-6 grid gap-3 sm:grid-cols-3">
            {steps.map(([head, body], i) => (
              <li key={head} className="rounded-[var(--radius-sm)] border border-line bg-surface/80 px-4 py-3.5">
                <p className="text-[13.5px] font-semibold text-text">
                  <span className="num mr-1.5 font-mono text-[12px] text-accent-ink">{i + 1}</span>
                  {head}
                </p>
                <p className="mt-1 text-[12.5px] leading-snug text-muted">{body}</p>
              </li>
            ))}
          </ol>
          <div className="mt-6 flex flex-wrap gap-2">
            <Link href={requestHref(input)} className={btn({ variant: "primary" })}>
              Ask us to measure this setup <ArrowRight size={16} />
            </Link>
            <Link href="/portal/calls/book" className={btn({ variant: "secondary" })}>
              <CalendarIcon size={16} />
              Book a call
            </Link>
          </div>
        </div>
      </div>
      {cost !== null && nums && (
        <div className="border-t border-line px-6 py-6 sm:px-7">
          <p className="text-[13.5px] font-medium text-text">Your GPU cost today</p>
          <p className="num mt-0.5 font-mono text-[12px] text-muted">
            {quantity(nums.gpus)} GPU{nums.gpus === 1 ? "" : "s"} × {unitPrice(nums.price, input.currency)} ×{" "}
            {quantity(nums.hours)} h
          </p>
          <div className="mt-4 grid grid-cols-2 gap-6">
            <Stat value={money(cost, input.currency)} label="a month" />
            <Stat value={money(cost * 12, input.currency)} label="a year" />
          </div>
          <p className="mt-4 text-[13px] leading-relaxed text-muted">
            What the faster engine saves on this appears here once your setup is measured.
          </p>
        </div>
      )}
      {measured.length > 0 && (
        <div className="border-t border-line bg-surface-2/40 px-6 py-5 sm:px-7">
          <p className="eyebrow">Measured today</p>
          <ul className="mt-3 space-y-2.5">
            {measured.map((p) => {
              const diff = differences(input, p);
              return (
                <li
                  key={p.profile_id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-sm)] border border-line bg-surface px-4 py-3"
                >
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-medium leading-snug text-text">{p.title}</p>
                    <p className="mt-0.5 text-[12.5px] text-muted">
                      <span className="font-medium text-accent-ink">{pct(p.gain_pct)}</span> measured
                      {diff.length > 0 && diff.length < 3 ? ` · differs from yours in ${listParts(diff)}` : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onUseProfile(p)}
                    className={btn({ variant: "secondary", size: "sm" })}
                  >
                    See its estimate
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Card>
  );
}

/** A number still to come: a quiet block where it will stand. */
function Ghost({ label, size = "md" }: { label: string; size?: "lg" | "md" }) {
  return (
    <div className="min-w-0">
      <span
        className={clsx(
          "block rounded-[8px] bg-surface-2",
          size === "lg" ? "h-[52px] w-[168px] sm:h-[60px] sm:w-[196px]" : "h-[34px] w-[120px] sm:h-[40px] sm:w-[140px]",
        )}
      />
      <p className="mt-2.5 text-[13.5px] leading-snug text-faint">{label}</p>
    </div>
  );
}

function Waiting({
  input,
  measured,
  onUseProfile,
}: {
  input: EstimateInput;
  measured: ProfileLive[];
  onUseProfile: (p: ProfileLive) => void;
}) {
  const id = useId();
  const parts: [string, boolean][] = [
    ["GPU", Boolean(input.gpu && (input.gpu !== "other" || input.gpuOther.trim().length >= 2))],
    ["Model", input.model.trim().length >= 2],
    ["Engine", Boolean(input.engine && (input.engine !== "other" || input.engineOther.trim().length >= 2))],
  ];
  const first = measured[0];
  return (
    <Card className="border-dashed">
      <div className="px-6 py-7 sm:px-7">
        <p className="eyebrow">Your estimate</p>
        <h2 id="estimate-result" className="sr-only">
          Your estimate
        </h2>
        <div className="mt-5" aria-hidden>
          <Ghost size="lg" label="more capacity on each GPU" />
          <div className="mt-7 grid grid-cols-2 gap-6 border-t border-dashed border-line-strong pt-6">
            <Ghost label="saved a month" />
            <Ghost label="saved a year" />
          </div>
        </div>
        <div className="mt-7 rounded-[var(--radius-sm)] bg-surface-2/70 px-4 py-4">
          <p id={`${id}-need`} className="text-[14px] font-medium text-text">
            Choose your GPU, model and engine to see your estimate.
          </p>
          <ul aria-labelledby={`${id}-need`} className="mt-3 flex flex-wrap gap-2">
            {parts.map(([name, done]) => (
              <li
                key={name}
                className={clsx(
                  "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12.5px]",
                  done ? "border-ok/30 bg-ok-quiet text-ok" : "border-line-strong bg-surface text-muted",
                )}
              >
                {done ? <CheckIcon size={13} /> : <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-line-strong" />}
                {name}
                <span className="sr-only">{done ? " chosen" : " still to choose"}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      {first && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface-2/40 px-6 py-5 sm:px-7">
          <div className="min-w-0">
            <p className="text-[13px] text-muted">Or start from our measured setup</p>
            <p className="mt-0.5 text-[13.5px] font-medium leading-snug text-text">
              {first.title} <span className="text-accent-ink">{pct(first.gain_pct)}</span>
            </p>
          </div>
          <button type="button" onClick={() => onUseProfile(first)} className={btn({ variant: "secondary", size: "sm" })}>
            Use this setup <ArrowRight size={14} />
          </button>
        </div>
      )}
    </Card>
  );
}

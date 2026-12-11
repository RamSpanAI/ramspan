"use client";

import { btn } from "@/components/portal/button";
import { Field, inputBorder, inputClass } from "@/components/portal/form";
import {
  ArrowLeft,
  ArrowRight,
  CalendarIcon,
  CheckIcon,
  ChevronDown,
  CopyIcon,
  MinusIcon,
  PlusIcon,
  TargetIcon,
} from "@/components/portal/icons";
import { useToast } from "@/components/portal/toast";
import {
  CURRENCIES,
  EMPTY_INPUT,
  HOURS_24_7,
  MAX_GPUS,
  QUERY_KEYS,
  currencySign,
  decimalMark,
  estimate,
  fromQuery,
  hasSetup,
  hoursFor,
  lessTime,
  money,
  numbers,
  parseAmount,
  parseWhole,
  problems,
  quantity,
  requestHref,
  sharePct,
  targetOf,
  toQuery,
  unitPrice,
  type Currency,
  type Estimate,
  type EstimateInput,
} from "@/lib/estimate";
import { labelOf, type Options } from "@/lib/portal-types";
import clsx from "clsx";
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

const STORE_KEY = "rs-portal-estimate-v1";
const TARGET_PICKS = [10, 25, 50];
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

/** The address wins for the setup and its target; the client's own price, currency and hours carry over from this
 *  browser. */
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
export function SavingsEstimate(props: { options: Options; initial: Partial<EstimateInput>; request: string | null }) {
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

function Calculator({
  options,
  initial,
  request,
}: {
  options: Options;
  initial: Partial<EstimateInput>;
  request: string | null;
}) {
  const [input, setInput] = useState<EstimateInput>(() => starting(initial));
  const [blurred, setBlurred] = useState<Partial<Record<keyof EstimateInput, boolean>>>({});
  const decimal = useMemo(() => decimalMark(typeof navigator === "undefined" ? undefined : navigator.language), []);
  const priceRef = useRef<HTMLInputElement>(null);
  const targetRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  // keep the inputs in this browser and in the address, so they survive a reload and can be shared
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

  const target = targetOf(input);
  const nums = numbers(input, decimal);
  const est = nums ? estimate(nums) : null;
  const empty = toQuery(input, decimal) === "";
  const chooseTarget = () => {
    targetRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    targetRef.current?.focus({ preventScroll: true });
  };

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

          <Field label="Model" error={shown("model")} hint="The Hugging Face id, or the name your team uses for it.">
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

        <div className="space-y-5 border-t border-line px-6 py-6 sm:px-7">
          <div>
            <h3 className="text-[15px] font-semibold text-text">Your target</h3>
            <p className="mt-0.5 text-[13.5px] leading-snug text-muted">
              The extra capacity that would make this worth rolling out for you.
            </p>
          </div>
          <Field
            label="Extra capacity on the same GPUs"
            error={shown("target")}
            hint="More requests per second on each GPU, within your latency limits."
          >
            {(a11y) => (
              <>
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="relative w-full min-[400px]:w-[240px]">
                    <input
                      {...a11y}
                      ref={targetRef}
                      name="target"
                      inputMode="numeric"
                      autoComplete="off"
                      value={input.target}
                      onChange={(e) => set("target", e.target.value.replace(/[^\d]/g, "").slice(0, 3))}
                      onBlur={() => blur("target")}
                      className={clsx(inputClass, inputBorder(shown("target")), "num pl-8 pr-[136px] font-mono")}
                    />
                    <span
                      aria-hidden
                      className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center font-mono text-[15px] text-muted"
                    >
                      +
                    </span>
                    <span className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-[13px] text-faint">
                      % more capacity
                    </span>
                  </div>
                  <div role="group" aria-label="Quick picks" className="flex flex-wrap gap-2">
                    {TARGET_PICKS.map((pick) => {
                      const on = target === pick;
                      return (
                        <button
                          key={pick}
                          type="button"
                          aria-pressed={on}
                          onClick={() => set("target", String(pick))}
                          className={clsx(
                            "num inline-flex h-9 items-center rounded-full border px-3.5 font-mono text-[13px] transition-colors",
                            on
                              ? "border-accent bg-accent-quiet text-accent-ink"
                              : "border-line bg-surface-2/60 text-muted hover:border-line-strong hover:text-text",
                          )}
                        >
                          +{pick}%
                        </button>
                      );
                    })}
                  </div>
                </div>
                {target !== null && (
                  <p className="mt-2.5 text-[13px] leading-snug text-text">
                    +{target}% capacity means{" "}
                    <span className="font-semibold text-accent-ink">{lessTime(target)} less GPU time</span> for the same
                    traffic.
                  </p>
                )}
              </>
            )}
          </Field>
        </div>

        {target !== null && (
          <button
            type="button"
            onClick={() => resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
            className="flex w-full items-center justify-between gap-3 rounded-b-[var(--radius-card)] border-t border-line bg-surface-2/60 px-6 py-4 text-left text-[14px] lg:hidden"
          >
            <span className="min-w-0 text-text">
              {est && est.savingMonth !== null ? (
                <>
                  <span className="font-semibold">{money(est.savingMonth, input.currency)}</span> a month
                </>
              ) : est ? (
                <>
                  <span className="font-semibold">{quantity(est.gpuHoursSaved)}</span> GPU-hours a month
                </>
              ) : (
                "Your savings"
              )}{" "}
              <span className="whitespace-nowrap">at your +{target}% target</span>
            </span>
            <span className="flex shrink-0 items-center gap-1 text-[13px] font-medium text-muted">
              See below <ChevronDown size={15} />
            </span>
          </button>
        )}
      </section>

      <div ref={resultRef} className="rise rise-2 min-w-0 scroll-mt-24 lg:sticky lg:top-24">
        {target !== null ? (
          <Result
            target={target}
            est={est}
            input={input}
            options={options}
            request={request}
            onAddPrice={() => priceRef.current?.focus()}
          />
        ) : (
          <Waiting input={input} decimal={decimal} onChooseTarget={chooseTarget} />
        )}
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

/** The setup as far as it is filled in: "8 × H100 PCIe · Qwen/Qwen3.8-27B-FP8 · vLLM", or "8 GPUs". */
function setupLine(input: EstimateInput, options: Options): string | null {
  const n = parseWhole(input.count);
  const count = n !== null && Number.isInteger(n) && n >= 1 ? n.toLocaleString("en-US") : null;
  const gpu =
    input.gpu === "other" ? input.gpuOther.trim() : input.gpu ? short(labelOf(options.gpus, input.gpu)) : "";
  const first = gpu ? (count ? `${count} × ${gpu}` : gpu) : count ? `${count} GPU${n === 1 ? "" : "s"}` : "";
  const engine =
    input.engine === "other" ? input.engineOther.trim() : input.engine ? labelOf(options.engines, input.engine) : "";
  const parts = [first, input.model.trim(), engine].filter(Boolean);
  // a no-break space keeps each dot with the part before it when the line wraps
  return parts.length ? parts.join("\u00a0· ") : null;
}

function CopyLink() {
  const toast = useToast();
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(window.location.href);
          toast("Link copied. It opens this page with your numbers.");
        } catch {
          toast("Copy the address from your browser to share this page.");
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

function Result({
  target,
  est,
  input,
  options,
  request,
  onAddPrice,
}: {
  target: number;
  est: Estimate | null;
  input: EstimateInput;
  options: Options;
  request: string | null;
  onAddPrice: () => void;
}) {
  const cur = input.currency;
  const line = setupLine(input, options);
  const factor = (1 + target / 100).toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
  const hasPrice = est !== null && est.savingMonth !== null;
  const priceTyped = input.price.trim() !== "";
  return (
    <Card>
      <div className="relative border-b border-line px-6 py-5 sm:px-7">
        <div aria-hidden className="glow pointer-events-none absolute -right-24 -top-32 h-[300px] w-[300px]" />
        <div className="relative flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1.5 rounded-full bg-accent-quiet px-2.5 py-[3px] text-[12px] font-medium text-accent-ink">
              <TargetIcon size={13} />
              At your +{target}% target
            </p>
            <h2 id="estimate-result" className="mt-3 text-[15px] font-semibold leading-snug tracking-[-0.01em] text-text">
              What reaching your target saves
            </h2>
            {line && <p className="mt-0.5 text-[13.5px] leading-snug text-muted">On {line}</p>}
          </div>
          <CopyLink />
        </div>
      </div>

      <div className="relative px-6 py-7 sm:px-7">
        <Stat
          size="lg"
          tone="accent"
          muted={!est}
          value={!est ? "—" : hasPrice ? money(est.savingMonth, cur) : quantity(est.gpuHoursSaved)}
          label={hasPrice || (!est && priceTyped) ? "a month" : "GPU-hours a month"}
        />
        <div className="mt-7 grid grid-cols-2 gap-x-6 gap-y-6 border-t border-line pt-6">
          <Stat
            muted={!est}
            value={!est ? "—" : hasPrice ? money(est.savingYear, cur) : quantity(est.gpuHoursSaved * 12)}
            label={hasPrice || (!est && priceTyped) ? "a year" : "GPU-hours a year"}
          />
          <Stat value={lessTime(target)} label="less GPU time for the same traffic" />
        </div>
        {!est ? (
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

      <div className="border-t border-line px-6 py-6 sm:px-7">
        <p className="text-[14.5px] leading-relaxed text-text">
          <strong className="font-semibold">
            +{target}% capacity means {lessTime(target)} less GPU time.
          </strong>{" "}
          Each GPU serves {target}% more requests within the same latency limits, so the same traffic needs 1 ÷{" "}
          {factor} = {sharePct(1 / (1 + target / 100))} of the GPU time it takes today.
        </p>
        {est && (
          <>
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
                label={`The same traffic at +${target}%`}
                detail={`${quantity(est.gpus)} ÷ ${factor}`}
                value={quantity(est.gpusNeeded, 2)}
                unit="GPUs' worth of time"
              />
              <Row
                label="What reaching your target saves"
                detail={
                  hasPrice
                    ? `${lessTime(target)} of your cost · ${quantity(est.gpuHoursSaved)} GPU-hours`
                    : `${lessTime(target)} of your GPU time`
                }
                value={hasPrice ? money(est.savingMonth, cur) : quantity(est.gpuHoursSaved)}
                unit={hasPrice ? "a month" : "GPU-hours a month"}
                strong
              />
            </dl>
          </>
        )}
        <p className="mt-3 text-[12.5px] leading-relaxed text-faint">
          Assumes the same traffic as today, on a fleet sized to it.
        </p>
      </div>

      <div className="flex items-start gap-3 border-t border-line bg-surface-2/40 px-6 py-5 sm:px-7">
        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ok-quiet text-ok">
          <CheckIcon size={14} />
        </span>
        <p className="text-[13.5px] leading-relaxed text-text">
          We confirm your target with you on a call. When an improvement reaches it, we show it to you on your setup
          before anything is rolled out.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-line px-6 py-4 sm:px-7">
        {request ? (
          <>
            <Link href={`/portal/calls/book?request=${request}`} className={btn({ variant: "primary" })}>
              <CalendarIcon size={16} />
              Book a call
            </Link>
            <Link href={`/portal/requests/${request}`} className={btn({ variant: "quiet" })}>
              <ArrowLeft size={16} />
              Back to your request
            </Link>
          </>
        ) : (
          <>
            <Link href={requestHref(input)} className={btn({ variant: "primary" })}>
              Send this as a request <ArrowRight size={16} />
            </Link>
            <Link href="/portal/calls/book" className={btn({ variant: "secondary" })}>
              <CalendarIcon size={16} />
              Book a call
            </Link>
          </>
        )}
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
  decimal,
  onChooseTarget,
}: {
  input: EstimateInput;
  decimal: "." | ",";
  onChooseTarget: () => void;
}) {
  const id = useId();
  const count = parseWhole(input.count);
  const price = parseAmount(input.price, decimal);
  const parts: [string, boolean][] = [
    [
      "Your GPUs",
      Boolean(input.gpu && (input.gpu !== "other" || input.gpuOther.trim().length >= 2)) &&
        count !== null &&
        Number.isInteger(count) &&
        count >= 1 &&
        count <= MAX_GPUS,
    ],
    ["Your target", false],
    ["Your price (optional)", price !== null && Number.isFinite(price) && price > 0],
  ];
  return (
    <Card className="border-dashed">
      <div className="px-6 py-7 sm:px-7">
        <p className="eyebrow">What reaching your target saves</p>
        <h2 id="estimate-result" className="sr-only">
          What reaching your target saves
        </h2>
        <div className="mt-5" aria-hidden>
          <Ghost size="lg" label="a month" />
          <div className="mt-7 grid grid-cols-2 gap-6 border-t border-dashed border-line-strong pt-6">
            <Ghost label="a year" />
            <Ghost label="less GPU time" />
          </div>
        </div>
        <div className="mt-7 rounded-[var(--radius-sm)] bg-surface-2/70 px-4 py-4">
          <p id={`${id}-need`} className="text-[14px] font-medium text-text">
            {input.target.trim()
              ? "Enter a target from 5% to 300% to see what reaching it saves."
              : "Enter your target to see what reaching it saves."}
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
                <span className="sr-only">{done ? " entered" : " still to enter"}</span>
              </li>
            ))}
          </ul>
          <button type="button" onClick={onChooseTarget} className={btn({ variant: "secondary", size: "sm", className: "mt-4" })}>
            <TargetIcon size={14} />
            Choose a target
          </button>
        </div>
      </div>
      <div className="border-t border-line bg-surface-2/40 px-6 py-5 sm:px-7">
        <p className="eyebrow">How a target works</p>
        <p className="mt-2 text-[13.5px] leading-relaxed text-muted">
          A target is extra capacity on the same GPUs: more requests per second, within your latency limits. The same
          traffic then needs less GPU time. For example, +25% capacity means 20% less GPU time.
        </p>
      </div>
    </Card>
  );
}

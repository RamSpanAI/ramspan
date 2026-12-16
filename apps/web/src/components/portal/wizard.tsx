"use client";

import { saveRequestAction } from "@/app/portal/actions";
import { btn } from "@/components/portal/button";
import { Field, FormAlert, inputBorder, inputClass, Spinner, TextArea, TextField } from "@/components/portal/form";
import { ArrowLeft, ArrowRight, CheckIcon, EditIcon, MinusIcon, PlusIcon } from "@/components/portal/icons";
import { lessTime, TARGET_MAX, TARGET_MIN } from "@/lib/estimate";
import {
  labelOf,
  matchProfile,
  pct,
  type EngineName,
  type Options,
  type Priority,
  type ProfileLive,
  type Setup,
} from "@/lib/portal-types";
import clsx from "clsx";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
  type FormEvent,
  type ReactNode,
} from "react";

const DRAFT_KEY = "rs-portal-draft-v1";
const STEP_NAMES = ["GPUs", "Model & engine", "Traffic", "Goals"] as const;
const CHECK_STEP = 5;

/** The wizard's working copy: strings for every text box, so half-typed numbers survive. */
type W = {
  gpu: string;
  gpuOther: string;
  count: string;
  model: string;
  quant: string;
  context: string;
  engine: string;
  engineOther: string;
  version: string;
  workloads: string[];
  prompt: string;
  output: string;
  peak: string;
  multiTurn: boolean;
  priority: string;
  ttft: string;
  tps: string;
  target: string;
  notes: string;
};

const EMPTY: W = {
  gpu: "",
  gpuOther: "",
  count: "1",
  model: "",
  quant: "",
  context: "",
  engine: "",
  engineOther: "",
  version: "",
  workloads: [],
  prompt: "",
  output: "",
  peak: "",
  multiTurn: false,
  priority: "more_requests",
  ttft: "",
  tps: "",
  target: "",
  notes: "",
};

const str = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));
const int = (s: string) => (s.trim() === "" ? null : Number(s.replace(/[,_\s]/g, "")));

function fromSetup(s: Partial<Setup> | undefined, notes = ""): W {
  if (!s) return { ...EMPTY, notes };
  return {
    gpu: s.gpu?.model ?? "",
    gpuOther: s.gpu?.other ?? "",
    count: str(s.gpu?.count ?? 1),
    model: s.model?.name ?? "",
    quant: s.model?.quantization ?? "",
    context: str(s.model?.context_tokens),
    engine: s.engine?.name ?? "",
    engineOther: s.engine?.other ?? "",
    version: s.engine?.version ?? "",
    workloads: s.traffic?.workloads ?? [],
    prompt: str(s.traffic?.prompt_tokens),
    output: str(s.traffic?.output_tokens),
    peak: str(s.traffic?.peak_rps),
    multiTurn: s.traffic?.multi_turn ?? false,
    priority: s.goals?.priority ?? "more_requests",
    ttft: str(s.goals?.ttft_ms),
    tps: str(s.goals?.tokens_per_s),
    target: str(s.goals?.target_gain_pct),
    notes,
  };
}

function toSetup(w: W): Setup {
  return {
    gpu: { model: w.gpu, ...(w.gpu === "other" ? { other: w.gpuOther.trim() } : {}), count: int(w.count) ?? 1 },
    model: { name: w.model.trim(), quantization: w.quant, context_tokens: int(w.context) },
    engine: {
      name: w.engine as EngineName,
      ...(w.version.trim() ? { version: w.version.trim() } : {}),
      ...(w.engine === "other" ? { other: w.engineOther.trim() } : {}),
    },
    traffic: {
      workloads: w.workloads,
      prompt_tokens: int(w.prompt) ?? 0,
      output_tokens: int(w.output) ?? 0,
      peak_rps: w.peak.trim() ? Number(w.peak) : null,
      multi_turn: w.multiTurn,
    },
    goals: {
      priority: w.priority as Priority,
      ttft_ms: int(w.ttft),
      tokens_per_s: int(w.tps),
      target_gain_pct: int(w.target),
    },
  };
}

type Errors = Partial<Record<keyof W, string>>;

function wholeIn(s: string, min: number, max: number): boolean {
  const n = int(s);
  return n !== null && Number.isInteger(n) && n >= min && n <= max;
}

function validate(step: number, w: W): Errors {
  const e: Errors = {};
  if (step === 1) {
    if (!w.gpu) e.gpu = "Choose the GPU you serve on.";
    if (w.gpu === "other" && w.gpuOther.trim().length < 2) e.gpuOther = "Name the GPU, for example “RTX 4090”.";
    if (!wholeIn(w.count, 1, 100_000)) e.count = "Enter a whole number from 1 to 100,000.";
  }
  if (step === 2) {
    const m = w.model.trim();
    if (m.length < 2 || m.length > 200) e.model = "Enter the model id, for example “Qwen/Qwen3.8-27B-FP8”.";
    if (!w.quant) e.quant = "Choose how the weights are stored.";
    if (w.context.trim() && !wholeIn(w.context, 1, 10_000_000)) e.context = "Enter a whole number of tokens.";
    if (!w.engine) e.engine = "Choose the serving engine.";
    if (w.engine === "other" && w.engineOther.trim().length < 2) e.engineOther = "Name the engine you run.";
  }
  if (step === 3) {
    if (!w.workloads.length) e.workloads = "Choose at least one kind of traffic.";
    if (!wholeIn(w.prompt, 1, 1_000_000)) e.prompt = "Enter a typical prompt length from 1 to 1,000,000 tokens.";
    if (!wholeIn(w.output, 1, 200_000)) e.output = "Enter a typical answer length from 1 to 200,000 tokens.";
    if (w.peak.trim() && !(Number(w.peak) > 0)) e.peak = "Enter a number above 0, or leave it empty.";
  }
  if (step === 4) {
    if (!w.priority) e.priority = "Choose what matters most.";
    if (w.ttft.trim() && !wholeIn(w.ttft, 1, 600_000))
      e.ttft = "Enter milliseconds as a whole number, or leave it empty.";
    if (w.tps.trim() && !wholeIn(w.tps, 1, 100_000))
      e.tps = "Enter tokens per second as a whole number, or leave it empty.";
    if (w.target.trim() && !wholeIn(w.target, TARGET_MIN, TARGET_MAX))
      e.target = `Enter a whole percent from ${TARGET_MIN} to ${TARGET_MAX}, or leave it empty.`;
  }
  return e;
}

type Draft = { v: 1; step: number; setup: Partial<Setup>; notes: string; saved_at?: string };

/** An existing request to change; `step` opens one step first instead of Check and send. */
type Edit = { id: string; setup: Setup; notes: string; step?: number };

/** GPUs, model, engine and target handed over by the Savings page. */
export type Prefill = Partial<Pick<W, "gpu" | "gpuOther" | "count" | "model" | "engine" | "engineOther" | "target">>;

function fromPrefill(p: Prefill): W {
  const w = { ...EMPTY, ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)) };
  return { ...w, quant: /fp8/i.test(w.model) ? "fp8" : "" };
}

function readDraft(): Draft | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as Draft;
    return d && d.v === 1 ? d : null;
  } catch {
    return null;
  }
}

const noop = () => () => {};

/** Renders a quiet placeholder on the server and during hydration, then the wizard with its saved draft. */
export function RequestWizard(props: {
  options: Options;
  edit?: Edit;
  prefill?: Prefill;
}) {
  const ready = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
  if (!ready)
    return (
      <div className="mt-8 space-y-4" aria-hidden>
        <div className="skeleton h-12 rounded-[var(--radius-sm)]" />
        <div className="skeleton h-[420px] rounded-[var(--radius-card)]" />
      </div>
    );
  return <Wizard {...props} />;
}

function Wizard({
  options,
  edit,
  prefill,
}: {
  options: Options;
  edit?: Edit;
  prefill?: Prefill;
}) {
  const router = useRouter();
  const filled = !edit && Boolean(prefill);
  const [restored] = useState(() => (edit || filled ? null : readDraft()));
  const [w, setW] = useState<W>(() =>
    edit
      ? fromSetup(edit.setup, edit.notes)
      : prefill
        ? fromPrefill(prefill)
        : restored
          ? fromSetup(restored.setup, restored.notes)
          : EMPTY,
  );
  const [step, setStep] = useState(() =>
    edit ? (edit.step ?? CHECK_STEP) : Math.min(Math.max(restored?.step ?? 1, 1), CHECK_STEP),
  );
  const [visited, setVisited] = useState(() => (edit ? CHECK_STEP : (restored?.step ?? 1)));
  const [errors, setErrors] = useState<Errors>({});
  const [savedAt, setSavedAt] = useState<string | null>(restored?.saved_at ?? null);
  const [showRestored, setShowRestored] = useState(Boolean(restored));
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const heading = useRef<HTMLHeadingElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const touched = useRef(false);

  // autosave the draft (new requests only), once the person has changed something
  useEffect(() => {
    if (edit || !touched.current) return;
    const t = setTimeout(() => {
      const at = new Date().toISOString();
      try {
        localStorage.setItem(
          DRAFT_KEY,
          JSON.stringify({ v: 1, step, setup: toSetup(w), notes: w.notes, saved_at: at } satisfies Draft),
        );
        setSavedAt(at);
      } catch {
        /* storage full or private mode: the wizard still works */
      }
    }, 400);
    return () => clearTimeout(t);
  }, [w, step, edit]);

  const set = <K extends keyof W>(k: K, v: W[K]) => {
    touched.current = true;
    setW((x) => ({ ...x, [k]: v }));
    if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined }));
  };

  const go = (n: number) => {
    touched.current = true;
    setStep(n);
    setVisited((v) => Math.max(v, n));
    setErrors({});
    requestAnimationFrame(() => {
      top.current?.scrollIntoView({ block: "start", behavior: "smooth" });
      heading.current?.focus({ preventScroll: true });
    });
  };

  const next = (e: FormEvent) => {
    e.preventDefault();
    const found = validate(step, w);
    if (Object.values(found).some(Boolean)) {
      setErrors(found);
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLElement>("[data-wizard] [aria-invalid='true'], [data-wizard] [data-invalid='true']")
          ?.focus(),
      );
      return;
    }
    go(step + 1);
  };

  const submit = () => {
    for (const s of [1, 2, 3, 4]) {
      const found = validate(s, w);
      if (Object.values(found).some(Boolean)) {
        setErrors(found);
        setStep(s);
        return;
      }
    }
    setSubmitError(null);
    start(async () => {
      const out = await saveRequestAction({ id: edit?.id, setup: toSetup(w), notes: w.notes });
      if (out.ok) {
        if (!edit) {
          try {
            localStorage.removeItem(DRAFT_KEY);
          } catch {
            /* the draft is already gone */
          }
        }
        router.push(`/portal/requests/${out.id}?flash=${edit ? "saved" : "sent"}`);
      } else if (out.code === "signed_out") {
        router.push(
          `/portal/signin?next=${encodeURIComponent(edit ? `/portal/requests/${edit.id}/edit` : "/portal/requests/new")}&ended=1`,
        );
      } else {
        setSubmitError(out.message);
      }
    });
  };

  const match = matchProfile(toSetup(w), options);

  return (
    <div ref={top} data-wizard className="scroll-mt-24">
      <Progress step={step} visited={visited} onGo={(n) => (n < step || n <= visited ? go(n) : undefined)} />

      {showRestored && step <= 4 && (
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-sm)] border border-line bg-surface-2/70 px-4 py-3 text-[14px]">
          <span className="text-muted">We kept your draft from your last visit.</span>
          <button
            type="button"
            className="link text-[13.5px]"
            onClick={() => {
              setW(EMPTY);
              setShowRestored(false);
              setVisited(1);
              go(1);
              try {
                localStorage.removeItem(DRAFT_KEY);
              } catch {
                /* the draft is already gone */
              }
            }}
          >
            Start over
          </button>
        </div>
      )}

      {filled && step <= 4 && !(match && step >= 2) && (
        <div className="mt-6 flex items-start gap-3 rounded-[var(--radius-sm)] border border-line bg-surface-2/70 px-4 py-3 text-[14px]">
          <CheckIcon size={16} className="mt-0.5 shrink-0 text-ok" />
          <span className="text-muted">
            {prefill?.target ? "Your GPUs, model, engine and target are" : "Your GPUs, model and engine are"} filled
            in from the Savings page.
            {match ? "" : " Add your traffic and goals, and we'll measure this setup."}
          </span>
        </div>
      )}

      {match && step >= 2 && <MatchBanner profile={match} />}

      {step <= 4 ? (
        <form onSubmit={next} noValidate className="mt-6">
          <div
            className="rounded-[var(--radius-card)] border border-line bg-surface"
            style={{ boxShadow: "var(--shadow)" }}
          >
            <div className="border-b border-line px-6 py-5 sm:px-8 sm:py-6">
              <p className="eyebrow">Step {step} of 4</p>
              <h2
                ref={heading}
                tabIndex={-1}
                className="font-display mt-2 text-[26px] leading-tight text-text outline-none sm:text-[30px]"
              >
                {
                  [
                    "Which GPUs do you serve on?",
                    "Model and engine",
                    "What does your traffic look like?",
                    "What should improve?",
                  ][step - 1]
                }
              </h2>
              <p className="mt-1.5 text-[14.5px] text-muted">
                {
                  [
                    "Pick the GPU model and how many serve this model.",
                    "The model you serve, how its weights are stored, and the engine that runs it.",
                    "The shape of a typical request. Rough numbers are fine; we refine them together.",
                    "What a better engine should give you, and any targets it must meet.",
                  ][step - 1]
                }
              </p>
            </div>
            <div className="space-y-8 px-6 py-7 sm:px-8 sm:py-8">
              {step === 1 && <StepGpus w={w} set={set} errors={errors} options={options} />}
              {step === 2 && <StepModel w={w} set={set} errors={errors} options={options} />}
              {step === 3 && <StepTraffic w={w} set={set} errors={errors} options={options} />}
              {step === 4 && <StepGoals w={w} set={set} errors={errors} options={options} />}
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-line px-6 py-4 sm:px-8">
              {step > 1 ? (
                <button type="button" onClick={() => go(step - 1)} className={btn({ variant: "secondary" })}>
                  <ArrowLeft size={16} /> Back
                </button>
              ) : (
                <Link href={edit ? `/portal/requests/${edit.id}` : "/portal"} className={btn({ variant: "quiet" })}>
                  Cancel
                </Link>
              )}
              <div className="flex items-center gap-4">
                {!edit && savedAt && (
                  <span className="hidden items-center gap-1.5 text-[12.5px] text-faint sm:inline-flex">
                    <CheckIcon size={13} /> Draft saved
                  </span>
                )}
                <button type="submit" className={btn({ variant: "primary" })}>
                  {step === 4 ? "Check details" : "Continue"} <ArrowRight size={16} />
                </button>
              </div>
            </div>
          </div>
          <div className="sr-only" aria-live="polite">
            {Object.values(errors).filter(Boolean).length
              ? `${Object.values(errors).filter(Boolean).length} field${Object.values(errors).filter(Boolean).length === 1 ? "" : "s"} need attention.`
              : ""}
          </div>
        </form>
      ) : (
        <CheckAndSend
          w={w}
          options={options}
          onEdit={go}
          onSubmit={submit}
          pending={pending}
          error={submitError}
          edit={Boolean(edit)}
          headingRef={heading}
          cancelHref={edit ? `/portal/requests/${edit.id}` : "/portal"}
        />
      )}
    </div>
  );
}

/* ── Progress ────────────────────────────────────────────────────────────────────────────────────── */

function Progress({ step, visited, onGo }: { step: number; visited: number; onGo: (n: number) => void }) {
  const all = [...STEP_NAMES, "Check and send"];
  return (
    <nav aria-label="Request steps">
      <div className="sm:hidden">
        <div className="flex items-baseline justify-between text-[13px]">
          <span className="font-medium text-text">{all[step - 1]}</span>
          <span className="num font-mono text-faint">{Math.min(step, 4)} / 4</span>
        </div>
        <div className="mt-2 grid grid-cols-5 gap-1.5" aria-hidden>
          {all.map((_, i) => (
            <span key={i} className={clsx("h-1.5 rounded-full", i < step ? "bg-accent" : "bg-surface-3")} />
          ))}
        </div>
      </div>
      <ol className="hidden items-center gap-2 sm:flex">
        {all.map((name, i) => {
          const n = i + 1;
          const done = n < step;
          const current = n === step;
          const reachable = n <= visited && !current;
          return (
            <li key={name} className="flex min-w-0 flex-auto items-center gap-2 last:flex-none">
              <button
                type="button"
                disabled={!reachable}
                onClick={() => onGo(n)}
                aria-current={current ? "step" : undefined}
                className={clsx(
                  "group inline-flex shrink-0 items-center gap-2.5 rounded-full py-1 pl-1 pr-3 text-[13.5px] transition-colors",
                  reachable ? "hover:bg-surface-2" : "cursor-default",
                )}
              >
                <span
                  className={clsx(
                    "flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 text-[12px] font-semibold",
                    done
                      ? "border-accent bg-accent text-on-accent"
                      : current
                        ? "border-accent bg-surface text-accent-ink shadow-[0_0_0_4px_var(--accent-quiet)]"
                        : "border-line-strong bg-surface text-faint",
                  )}
                >
                  {done ? <CheckIcon size={14} /> : <span className="num font-mono">{n}</span>}
                </span>
                <span
                  className={clsx(
                    "whitespace-nowrap",
                    current ? "font-semibold text-text" : done ? "text-text" : "text-muted",
                  )}
                >
                  {name}
                </span>
              </button>
              {n < all.length && (
                <span
                  aria-hidden
                  className={clsx("h-[2px] min-w-4 flex-1 rounded-full", n < step ? "bg-accent/60" : "bg-line")}
                />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function MatchBanner({ profile }: { profile: ProfileLive }) {
  return (
    <div
      role="status"
      className="rise mt-6 flex flex-col gap-3 overflow-hidden rounded-[var(--radius-card)] border border-ok/30 bg-ok-quiet px-5 py-4 sm:flex-row sm:items-center sm:gap-5"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface text-ok">
        <span aria-hidden className="live-dot" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[14.5px] font-semibold text-text">
          Your setup matches a live profile — you&apos;ll see its results right after you send this.
        </p>
        <p className="mt-0.5 text-[13px] text-muted">{profile.title}</p>
      </div>
      {profile.gain_pct !== null && (
        <div className="shrink-0 sm:text-right">
          <p className="font-display text-[28px] leading-none text-ok">{pct(profile.gain_pct)}</p>
          <p className="mt-1 text-[12px] text-muted">more requests per GPU so far</p>
        </div>
      )}
    </div>
  );
}

/* ── Steps ───────────────────────────────────────────────────────────────────────────────────────── */

type StepProps = {
  w: W;
  set: <K extends keyof W>(k: K, v: W[K]) => void;
  errors: Errors;
  options: Options;
};

function ErrorLine({ id, children }: { id?: string; children?: ReactNode }) {
  if (!children) return null;
  return (
    <p id={id} className="mt-2 text-[13px] leading-snug text-danger">
      {children}
    </p>
  );
}

/** A group of choices drawn as cards or chips; real radio or checkbox inputs underneath. */
function ChoiceGroup({
  legend,
  hint,
  error,
  children,
  optional,
}: {
  legend: ReactNode;
  hint?: ReactNode;
  error?: string;
  children: ReactNode;
  optional?: boolean;
}) {
  const id = useId();
  return (
    <fieldset
      aria-describedby={[error ? `${id}-e` : null, hint ? `${id}-h` : null].filter(Boolean).join(" ") || undefined}
      data-invalid={error ? "true" : undefined}
      tabIndex={error ? -1 : undefined}
      className="min-w-0 outline-none"
    >
      <legend className="mb-1 text-[14px] font-medium text-text">
        {legend}
        {optional && <span className="ml-1.5 font-normal text-faint">(optional)</span>}
      </legend>
      {hint && (
        <p id={`${id}-h`} className="mb-3 text-[13px] text-muted">
          {hint}
        </p>
      )}
      {!hint && <div className="mb-3" />}
      {children}
      <ErrorLine id={`${id}-e`}>{error}</ErrorLine>
    </fieldset>
  );
}

function OptionCard({
  type = "radio",
  name,
  checked,
  onChange,
  title,
  meta,
  hint,
  invalid,
}: {
  type?: "radio" | "checkbox";
  name: string;
  checked: boolean;
  onChange: () => void;
  title: ReactNode;
  meta?: ReactNode;
  hint?: ReactNode;
  invalid?: boolean;
}) {
  return (
    <label
      className={clsx(
        "group relative flex cursor-pointer gap-3 rounded-[12px] border bg-surface px-4 py-3.5 transition-[border-color,background-color,box-shadow] duration-150 has-[:focus-visible]:shadow-[var(--focus)]",
        hint ? "items-start" : "items-center",
        checked
          ? "border-accent bg-accent-quiet/50 shadow-[inset_0_0_0_1px_var(--accent)]"
          : invalid
            ? "border-danger/35 hover:border-danger/70"
            : "border-line-strong hover:border-text/35",
      )}
    >
      <input type={type} name={name} checked={checked} onChange={onChange} className="peer sr-only" />
      <span className="min-w-0 flex-1">
        <span className="block text-[14.5px] font-semibold leading-snug text-text">{title}</span>
        {meta && <span className="num mt-0.5 block font-mono text-[12px] text-muted">{meta}</span>}
        {hint && <span className="mt-1 block text-[13px] leading-snug text-muted">{hint}</span>}
      </span>
      <span
        aria-hidden
        className={clsx(
          "flex h-[18px] w-[18px] shrink-0 items-center justify-center border transition-colors",
          hint && "mt-0.5",
          type === "radio" ? "rounded-full" : "rounded-[5px]",
          checked ? "border-accent bg-accent text-on-accent" : "border-line-strong bg-surface",
        )}
      >
        {checked && <CheckIcon size={12} />}
      </span>
    </label>
  );
}

function Chip({
  name,
  checked,
  onChange,
  children,
  type = "radio",
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  children: ReactNode;
  type?: "radio" | "checkbox";
}) {
  return (
    <label
      className={clsx(
        "inline-flex h-10 cursor-pointer items-center gap-2 rounded-full border px-4 text-[14px] transition-colors has-[:focus-visible]:shadow-[var(--focus)]",
        checked
          ? "border-accent bg-accent text-on-accent"
          : "border-line-strong bg-surface text-text hover:border-text/35 hover:bg-surface-2",
      )}
    >
      <input type={type} name={name} checked={checked} onChange={onChange} className="sr-only" />
      {checked && <CheckIcon size={14} />}
      {children}
    </label>
  );
}

function gpuName(label: string): string {
  return label.replace(/\s*\d+\s*GB$/i, "");
}

function StepGpus({ w, set, errors, options }: StepProps) {
  const count = int(w.count) ?? 0;
  const bump = (d: number) =>
    set("count", String(Math.min(100_000, Math.max(1, (Number.isFinite(count) ? count : 0) + d))));
  return (
    <>
      <ChoiceGroup legend="GPU model" error={errors.gpu}>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
          {options.gpus.map((g) => (
            <OptionCard
              key={g.id}
              name="gpu"
              checked={w.gpu === g.id}
              onChange={() => set("gpu", g.id)}
              title={g.id === "other" ? "Other" : gpuName(g.label)}
              meta={g.memory_gb ? `${g.memory_gb} GB` : g.id === "other" ? "any" : undefined}
              invalid={Boolean(errors.gpu)}
            />
          ))}
        </div>
      </ChoiceGroup>
      {w.gpu === "other" && (
        <TextField
          label="Which GPU?"
          name="gpuOther"
          value={w.gpuOther}
          onChange={(v) => set("gpuOther", v)}
          error={errors.gpuOther}
          placeholder="e.g. RTX 4090 24GB"
          autoFocus
        />
      )}
      <Field
        label="How many of these GPUs serve this model?"
        hint="Across your whole fleet. A rough number is fine."
        error={errors.count}
      >
        {(a11y) => (
          <div className="flex w-fit items-stretch overflow-hidden rounded-[var(--radius-sm)] border border-line-strong bg-surface">
            <button
              type="button"
              onClick={() => bump(-1)}
              disabled={count <= 1}
              aria-label="One fewer GPU"
              className="inline-flex w-11 items-center justify-center text-muted transition-colors hover:bg-surface-2 hover:text-text disabled:opacity-40"
            >
              <MinusIcon size={16} />
            </button>
            <input
              {...a11y}
              inputMode="numeric"
              name="count"
              value={w.count}
              onChange={(e) => set("count", e.target.value.replace(/[^\d]/g, ""))}
              className="num h-11 w-24 border-x border-line bg-surface text-center font-mono text-[16px] text-text focus:outline-none"
            />
            <button
              type="button"
              onClick={() => bump(1)}
              aria-label="One more GPU"
              className="inline-flex w-11 items-center justify-center text-muted transition-colors hover:bg-surface-2 hover:text-text"
            >
              <PlusIcon size={16} />
            </button>
          </div>
        )}
      </Field>
    </>
  );
}

const POPULAR_MODELS = [
  "meta-llama/Llama-3.3-70B-Instruct",
  "Qwen/Qwen3-32B",
  "mistralai/Mistral-Small-3.1-24B-Instruct-2503",
  "google/gemma-3-27b-it",
];

function StepModel({ w, set, errors, options }: StepProps) {
  const live = options.open_profiles.map((p) => p.model);
  const suggestions = [...new Set([...live, ...POPULAR_MODELS])];
  const pick = (m: string) => {
    set("model", m);
    if (!w.quant && /fp8/i.test(m)) set("quant", "fp8");
  };
  return (
    <>
      <div>
        <TextField
          label="Model"
          name="model"
          value={w.model}
          onChange={(v) => set("model", v)}
          error={errors.model}
          placeholder="e.g. Qwen/Qwen3.8-27B-FP8"
          hint="The Hugging Face id, or the name your team uses for it."
          spellCheck={false}
          autoCapitalize="none"
          autoComplete="off"
        />
        <div className="mt-3 flex flex-wrap gap-2" aria-label="Suggestions">
          {suggestions.map((m) => {
            const isLive = live.includes(m);
            const on = w.model.trim() === m;
            return (
              <button
                key={m}
                type="button"
                onClick={() => pick(m)}
                aria-pressed={on}
                className={clsx(
                  "inline-flex h-8 max-w-full items-center gap-2 rounded-full border px-3 font-mono text-[12px] transition-colors",
                  on
                    ? "border-accent bg-accent-quiet text-accent-ink"
                    : "border-line bg-surface-2/60 text-muted hover:border-line-strong hover:text-text",
                )}
              >
                {isLive && <span aria-hidden className="live-dot text-ok" />}
                <span className="truncate">{m}</span>
                {isLive && <span className="font-sans text-[11px] font-medium text-ok">Live profile</span>}
              </button>
            );
          })}
        </div>
      </div>
      <ChoiceGroup legend="Quantization" hint="How the weights are stored on the GPU." error={errors.quant}>
        <div className="flex flex-wrap gap-2">
          {options.quantizations.map((q) => (
            <Chip key={q.id} name="quant" checked={w.quant === q.id} onChange={() => set("quant", q.id)}>
              {q.label}
            </Chip>
          ))}
        </div>
      </ChoiceGroup>
      <TextField
        label="Longest context you serve"
        optional
        name="context"
        inputMode="numeric"
        value={w.context}
        onChange={(v) => set("context", v.replace(/[^\d]/g, ""))}
        error={errors.context}
        placeholder="e.g. 32768"
        hint="In tokens: the engine's max model length, if you set one."
        className="sm:max-w-[360px]"
      />
      <div className="border-t border-line pt-8">
        <ChoiceGroup legend="Serving engine" error={errors.engine}>
          <div className="flex flex-wrap gap-2">
            {options.engines.map((e) => (
              <Chip key={e.id} name="engine" checked={w.engine === e.id} onChange={() => set("engine", e.id)}>
                {e.label}
              </Chip>
            ))}
          </div>
        </ChoiceGroup>
        <div className="mt-6 grid gap-5 sm:grid-cols-2">
          {w.engine === "other" && (
            <TextField
              label="Which engine?"
              name="engineOther"
              value={w.engineOther}
              onChange={(v) => set("engineOther", v)}
              error={errors.engineOther}
              placeholder="e.g. LMDeploy"
            />
          )}
          <TextField
            label="Engine version"
            optional
            name="version"
            value={w.version}
            onChange={(v) => set("version", v)}
            placeholder="e.g. 0.34.0"
            hint="Helps us pin the exact build you run."
            spellCheck={false}
          />
        </div>
      </div>
    </>
  );
}

function Presets({
  value,
  onPick,
  presets,
  label,
}: {
  value: string;
  onPick: (v: string) => void;
  presets: [string, number][];
  label: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="mt-2.5 inline-flex rounded-[var(--radius-sm)] border border-line bg-surface-2/60 p-1"
    >
      {presets.map(([name, n]) => {
        const on = int(value) === n;
        return (
          <button
            key={name}
            type="button"
            aria-pressed={on}
            onClick={() => onPick(String(n))}
            className={clsx(
              "rounded-[7px] px-3 py-1.5 text-[12.5px] transition-colors",
              on ? "bg-surface font-medium text-text shadow-[var(--shadow)]" : "text-muted hover:text-text",
            )}
          >
            {name} <span className="num font-mono text-[11.5px] text-faint">{n.toLocaleString("en-US")}</span>
          </button>
        );
      })}
    </div>
  );
}

function NumberWithUnit({
  label,
  name,
  value,
  onChange,
  unit,
  error,
  hint,
  optional,
  placeholder,
  decimal,
  children,
}: {
  label: ReactNode;
  name: string;
  value: string;
  onChange: (v: string) => void;
  unit: string;
  error?: string;
  hint?: ReactNode;
  optional?: boolean;
  placeholder?: string;
  decimal?: boolean;
  children?: ReactNode;
}) {
  return (
    <Field label={label} optional={optional} error={error} hint={hint}>
      {(a11y) => (
        <>
          <div className="relative">
            <input
              {...a11y}
              name={name}
              inputMode={decimal ? "decimal" : "numeric"}
              value={value}
              placeholder={placeholder}
              onChange={(e) => onChange(e.target.value.replace(decimal ? /[^\d.]/g : /[^\d]/g, ""))}
              className={clsx(inputClass, inputBorder(error), "num pr-24 font-mono")}
            />
            <span className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-[13px] text-faint">
              {unit}
            </span>
          </div>
          {children}
        </>
      )}
    </Field>
  );
}

function StepTraffic({ w, set, errors, options }: StepProps) {
  const toggle = (id: string) =>
    set("workloads", w.workloads.includes(id) ? w.workloads.filter((x) => x !== id) : [...w.workloads, id].slice(0, 6));
  return (
    <>
      <ChoiceGroup legend="What kind of traffic?" hint="Choose all that apply." error={errors.workloads}>
        <div className="grid gap-2.5 sm:grid-cols-2">
          {options.workloads.map((o) => (
            <OptionCard
              key={o.id}
              type="checkbox"
              name="workloads"
              checked={w.workloads.includes(o.id)}
              onChange={() => toggle(o.id)}
              title={o.label}
              hint={o.hint}
              invalid={Boolean(errors.workloads)}
            />
          ))}
        </div>
      </ChoiceGroup>
      <div className="grid gap-7 border-t border-line pt-8 md:grid-cols-2">
        <NumberWithUnit
          label="Typical prompt length"
          name="prompt"
          value={w.prompt}
          onChange={(v) => set("prompt", v)}
          unit="tokens in"
          error={errors.prompt}
          placeholder="2000"
          hint="A typical request, including system prompt and context. One token is about ¾ of a word."
        >
          <Presets
            label="Prompt length presets"
            value={w.prompt}
            onPick={(v) => set("prompt", v)}
            presets={[
              ["Short", 500],
              ["Medium", 2000],
              ["Long", 8000],
            ]}
          />
        </NumberWithUnit>
        <NumberWithUnit
          label="Typical answer length"
          name="output"
          value={w.output}
          onChange={(v) => set("output", v)}
          unit="tokens out"
          error={errors.output}
          placeholder="300"
          hint="How long a typical answer runs."
        >
          <Presets
            label="Answer length presets"
            value={w.output}
            onPick={(v) => set("output", v)}
            presets={[
              ["Short", 150],
              ["Medium", 500],
              ["Long", 1500],
            ]}
          />
        </NumberWithUnit>
      </div>
      <div className="grid gap-7 md:grid-cols-2">
        <NumberWithUnit
          label="Peak requests per second"
          optional
          name="peak"
          value={w.peak}
          onChange={(v) => set("peak", v)}
          unit="req/s"
          decimal
          error={errors.peak}
          placeholder="40"
          hint="At your busiest hour, across the whole fleet."
        />
        <Toggle
          checked={w.multiTurn}
          onChange={(v) => set("multiTurn", v)}
          label="Multi-turn conversations"
          hint="Later turns send earlier ones again, so the engine can reuse cached context."
        />
      </div>
    </>
  );
}

function Toggle({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint: string;
}) {
  const id = useId();
  return (
    <div className="min-w-0">
      <p id={`${id}-l`} className="mb-1.5 text-[14px] font-medium text-text">
        {label}
      </p>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-l`}
        aria-describedby={`${id}-h`}
        onClick={() => onChange(!checked)}
        className="flex h-11 w-full items-center gap-3 rounded-[var(--radius-sm)] border border-line-strong bg-surface px-3.5 text-left transition-colors hover:border-text/35"
      >
        <span
          aria-hidden
          className={clsx(
            "relative h-6 w-10 shrink-0 rounded-full transition-colors",
            checked ? "bg-accent" : "bg-surface-3",
          )}
        >
          <span
            className={clsx(
              "absolute top-0.5 h-5 w-5 rounded-full bg-surface shadow transition-[left] duration-150",
              checked ? "left-[18px]" : "left-0.5",
            )}
          />
        </span>
        <span className="text-[14px] text-text">
          {checked ? "Yes, conversations have several turns" : "No, mostly single requests"}
        </span>
      </button>
      <p id={`${id}-h`} className="mt-1.5 text-[13px] leading-snug text-muted">
        {hint}
      </p>
    </div>
  );
}

const TARGET_PICKS = [10, 25, 50];

function StepGoals({ w, set, errors, options }: StepProps) {
  return (
    <>
      <ChoiceGroup legend="What matters most?" error={errors.priority}>
        <div className="grid gap-2.5 md:grid-cols-3">
          {options.priorities.map((p) => (
            <OptionCard
              key={p.id}
              name="priority"
              checked={w.priority === p.id}
              onChange={() => set("priority", p.id)}
              title={p.label}
              hint={p.hint}
            />
          ))}
        </div>
      </ChoiceGroup>
      <div className="border-t border-line pt-8">
        <p className="text-[14px] font-medium text-text">
          Latency targets <span className="font-normal text-faint">(optional)</span>
        </p>
        <p className="mt-1 text-[13px] text-muted">
          Targets a faster engine must keep. Leave them empty if you have none yet.
        </p>
        <div className="mt-4 grid gap-7 md:grid-cols-2">
          <NumberWithUnit
            label="Time to first token"
            name="ttft"
            value={w.ttft}
            onChange={(v) => set("ttft", v)}
            unit="ms"
            error={errors.ttft}
            placeholder="1500"
            hint="How long until the answer starts to appear."
          />
          <NumberWithUnit
            label="Streaming speed"
            name="tps"
            value={w.tps}
            onChange={(v) => set("tps", v)}
            unit="tokens/s"
            error={errors.tps}
            placeholder="30"
            hint="How fast the answer streams for one user, once it starts."
          />
        </div>
      </div>
      <div className="border-t border-line pt-8">
        <TargetField value={w.target} onChange={(v) => set("target", v)} error={errors.target} />
      </div>
      <div className="border-t border-line pt-8">
        <TextArea
          label="Anything else we should know?"
          optional
          name="notes"
          value={w.notes}
          onChange={(v) => set("notes", v)}
          maxLength={2000}
          rows={4}
          placeholder="Peak hours, regions, how you run the engine today, what you'd like to try…"
        />
      </div>
    </>
  );
}

/** The client's own target: extra capacity within the latency targets, with a few quick picks and what it means. */
function TargetField({ value, onChange, error }: { value: string; onChange: (v: string) => void; error?: string }) {
  const id = useId();
  const n = int(value);
  const valid = n !== null && Number.isInteger(n) && n >= TARGET_MIN && n <= TARGET_MAX;
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="text-[14px] font-medium text-text">
        Your target <span className="font-normal text-faint">(optional)</span>
      </label>
      <p id={`${id}-h`} className="mt-1 max-w-[640px] text-[13px] leading-snug text-muted">
        The extra capacity that would make this worth rolling out for you. Latency targets are the limits each request
        must meet; your target is how many more requests per second you want within them.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-[280px]">
          <input
            id={id}
            name="target"
            inputMode="numeric"
            autoComplete="off"
            value={value}
            aria-invalid={error ? true : undefined}
            aria-describedby={[error ? `${id}-e` : null, `${id}-h`, `${id}-n`].filter(Boolean).join(" ")}
            onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, "").slice(0, 3))}
            className={clsx(inputClass, inputBorder(error), "num pl-8 pr-[136px] font-mono")}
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
            const on = n === pick;
            return (
              <button
                key={pick}
                type="button"
                aria-pressed={on}
                onClick={() => onChange(String(pick))}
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
      <ErrorLine id={`${id}-e`}>{error}</ErrorLine>
      <p
        id={`${id}-n`}
        className={clsx("mt-3 text-[13px] leading-relaxed text-muted", error && "hidden")}
        aria-live="polite"
      >
        {valid ? (
          <>
            <span className="font-medium text-text">
              +{n}% capacity means {lessTime(n)} less GPU time
            </span>{" "}
            for the same traffic. We confirm your target with you on a call.
          </>
        ) : (
          "Leave it empty if you'd rather settle it with us on a call."
        )}
      </p>
    </div>
  );
}

/* ── Check and send ──────────────────────────────────────────────────────────────────────────────── */

function CheckAndSend({
  w,
  options,
  onEdit,
  onSubmit,
  pending,
  error,
  edit,
  headingRef,
  cancelHref,
}: {
  w: W;
  options: Options;
  onEdit: (step: number) => void;
  onSubmit: () => void;
  pending: boolean;
  error: string | null;
  edit: boolean;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  cancelHref: string;
}) {
  const s = toSetup(w);
  const gpu = w.gpu === "other" ? w.gpuOther : labelOf(options.gpus, w.gpu);
  const engine = w.engine === "other" ? w.engineOther : labelOf(options.engines, w.engine);
  const n = (v: number | null | undefined) => (v === null || v === undefined ? null : v.toLocaleString("en-US"));
  const sections: { step: number; title: string; rows: [string, ReactNode][] }[] = [
    { step: 1, title: "GPUs", rows: [["Fleet", `${n(s.gpu.count)} × ${gpu}`]] },
    {
      step: 2,
      title: "Model and engine",
      rows: [
        [
          "Model",
          <span key="m" className="break-all font-mono text-[13.5px]">
            {s.model.name}
          </span>,
        ],
        ["Quantization", labelOf(options.quantizations, w.quant)],
        ["Longest context", s.model.context_tokens ? `${n(s.model.context_tokens)} tokens` : "Not set"],
        ["Engine", [engine, s.engine.version].filter(Boolean).join(" ")],
      ],
    },
    {
      step: 3,
      title: "Traffic",
      rows: [
        ["Kind of traffic", w.workloads.map((x) => labelOf(options.workloads, x)).join(", ")],
        ["Typical request", `${n(s.traffic.prompt_tokens)} tokens in · ${n(s.traffic.output_tokens)} tokens out`],
        ["Peak", s.traffic.peak_rps ? `${s.traffic.peak_rps.toLocaleString("en-US")} req/s` : "Not set"],
        ["Multi-turn", s.traffic.multi_turn ? "Yes" : "No"],
      ],
    },
    {
      step: 4,
      title: "Goals",
      rows: [
        ["Priority", labelOf(options.priorities, w.priority)],
        [
          "Latency targets",
          [
            s.goals.ttft_ms ? `First token within ${n(s.goals.ttft_ms)} ms` : null,
            s.goals.tokens_per_s ? `${n(s.goals.tokens_per_s)} tokens/s streaming` : null,
          ]
            .filter(Boolean)
            .join(" · ") || "None set",
        ],
        [
          "Your target",
          s.goals.target_gain_pct ? (
            <span key="t">
              +{s.goals.target_gain_pct}% more capacity
              <span className="text-muted"> · {lessTime(s.goals.target_gain_pct)} less GPU time</span>
            </span>
          ) : (
            "Not set"
          ),
        ],
        [
          "Notes",
          w.notes.trim() ? (
            <span key="n" className="whitespace-pre-line">
              {w.notes.trim()}
            </span>
          ) : (
            "None"
          ),
        ],
      ],
    },
  ];
  return (
    <div className="mt-6">
      <div
        className="rounded-[var(--radius-card)] border border-line bg-surface"
        style={{ boxShadow: "var(--shadow)" }}
      >
        <div className="border-b border-line px-6 py-5 sm:px-8 sm:py-6">
          <p className="eyebrow">{edit ? "Your changes" : "Last step"}</p>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="font-display mt-2 text-[26px] leading-tight text-text outline-none sm:text-[30px]"
          >
            {edit ? "Check your changes" : "Check and send"}
          </h2>
          <p className="mt-1.5 text-[14.5px] text-muted">
            {edit
              ? "Save to update your request. The team sees the new version straight away."
              : "Check the details. You can still change them while your request is received or being checked."}
          </p>
        </div>
        <div className="divide-y divide-line">
          {sections.map((sec) => (
            <section key={sec.step} className="grid gap-4 px-6 py-6 sm:px-8 md:grid-cols-[180px_1fr_auto] md:gap-8">
              <h3 className="text-[15px] font-semibold text-text">{sec.title}</h3>
              <dl className="grid min-w-0 gap-3">
                {sec.rows.map(([k, v]) => (
                  <div key={k} className="grid gap-0.5 sm:grid-cols-[150px_1fr] sm:gap-4">
                    <dt className="text-[13px] text-muted">{k}</dt>
                    <dd className="min-w-0 text-[14.5px] text-text">{v}</dd>
                  </div>
                ))}
              </dl>
              <div>
                <button
                  type="button"
                  onClick={() => onEdit(sec.step)}
                  className={btn({ variant: "quiet", size: "sm", className: "-ml-3 md:ml-0" })}
                  aria-label={`Edit ${sec.title.toLowerCase()}`}
                >
                  <EditIcon size={14} /> Edit
                </button>
              </div>
            </section>
          ))}
        </div>
        {error && (
          <div className="px-6 pb-2 sm:px-8">
            <FormAlert>{error}</FormAlert>
          </div>
        )}
        <div className="flex flex-col-reverse gap-3 border-t border-line px-6 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => onEdit(4)} className={btn({ variant: "secondary" })}>
              <ArrowLeft size={16} /> Back
            </button>
            <Link href={cancelHref} className={btn({ variant: "quiet" })}>
              Cancel
            </Link>
          </div>
          <button
            type="button"
            onClick={onSubmit}
            disabled={pending}
            aria-busy={pending || undefined}
            className={btn({ variant: "primary", size: "lg" })}
          >
            {pending && <Spinner />}
            {pending ? (edit ? "Saving…" : "Sending…") : edit ? "Save changes" : "Send request"}
            {!pending && <ArrowRight size={17} />}
          </button>
        </div>
      </div>
    </div>
  );
}

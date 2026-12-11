/** Client portal shapes, as the client API returns them, and small helpers both the server and the browser use.
 *  This file holds plain data and functions, so client components may import it too. */

export type Account = {
  id: string;
  email: string;
  name: string;
  company: string;
  job_title: string | null;
  phone: string | null;
  confirmed: boolean;
  created_at: string;
};

export type Session = { token: string; expires_at: string };

export type GpuModel = string;
export type EngineName = "vllm" | "sglang" | "tensorrt_llm" | "tgi" | "other";
export type Priority = "more_requests" | "lower_latency" | "lower_cost";

export type Setup = {
  gpu: { model: GpuModel; other?: string | null; count: number };
  model: { name: string; quantization: string; context_tokens?: number | null };
  engine: { name: EngineName; version?: string | null; other?: string | null };
  traffic: {
    workloads: string[];
    prompt_tokens: number;
    output_tokens: number;
    peak_rps?: number | null;
    multi_turn: boolean;
  };
  goals: {
    priority: Priority;
    ttft_ms?: number | null;
    tokens_per_s?: number | null;
    /** The client's own target: extra capacity on the same GPUs, in whole percent (25 means +25%). */
    target_gain_pct?: number | null;
  };
};

/** The target the RamSpan team agreed with the client, usually on a call. */
export type AgreedTarget = { gain_pct: number; at: string | null };

export type RequestStatus =
  "submitted" | "in_review" | "accepted" | "live" | "improved" | "deployed" | "declined" | "withdrawn";

export type RequestSummary = {
  id: string;
  status: RequestStatus;
  status_label: string;
  title: string;
  matched: boolean;
  created_at: string;
  updated_at: string;
};

export type RequestEvent = {
  at: string;
  status: RequestStatus;
  status_label: string;
  actor_kind: "client" | "team" | "system";
  actor_name: string | null;
  message: string | null;
};

export type ProfileLive = {
  profile_id: string;
  version: string;
  title: string;
  hardware: string;
  model: string;
  engine: string;
  baseline_rps: number | null;
  champion_rps: number | null;
  gain_pct: number | null;
  champion_version: number | null;
  champion_since: string | null;
  submissions_total: number | null;
  updated_at: string;
  /** The form ids this profile pins, so the wizard can show a match as the client types. */
  match?: { gpu: string; model: string; engine: string };
};

export type DeploySteps = {
  base_image: string;
  patch_url: string;
  /** Every patch in the order it applies; the last one is patch_url. */
  patch_urls?: string[];
  engine_args: string[];
  dockerfile: string;
  run_command: string;
  note: string;
};

export type RequestDetail = RequestSummary & {
  /** The client-facing sentence for the current status, or the team's message when closed. */
  status_note?: string | null;
  setup: Setup;
  /** Set once the team has confirmed a target with the client. */
  agreed_target?: AgreedTarget | null;
  notes: string | null;
  events: RequestEvent[];
  profile: ProfileLive | null;
  deploy: DeploySteps | null;
  can_edit: boolean;
  can_withdraw: boolean;
};

export type Booking = {
  id: string;
  starts_at: string;
  ends_at: string;
  status: "booked" | "cancelled" | "done" | "no_show";
  topic: string | null;
  request_id: string | null;
  meeting_link: string | null;
  host_name: string | null;
  created_at: string;
  /** The last change (booked, moved, a new join link): calendar files count their version from it. */
  updated_at?: string | null;
  client_timezone?: string | null;
  cancelled_by?: "client" | "team" | null;
  /** True while the client may still move or cancel it. */
  can_change?: boolean;
};

export type Slot = { starts_at: string; ends_at: string };

export type BookingSettings = {
  timezone: string;
  slot_minutes: number;
  min_notice_hours: number;
  horizon_days: number;
};

export type Option = { id: string; label: string };
export type Options = {
  gpus: (Option & { memory_gb: number | null })[];
  quantizations: Option[];
  engines: Option[];
  workloads: (Option & { hint: string })[];
  priorities: (Option & { hint: string })[];
  open_profiles: ProfileLive[];
  /** On when the portal's emails are on: a forgotten password arrives as a link within a minute. */
  email?: { on: boolean };
};

/** How a forgotten-password request is answered: a link by email, or by the team. The same for every address. */
export type HelpDelivery = "email" | "team";

/** The email that follows a booking, move or cancel: on its way, email off, past today's email limit, or no change. */
export type CallEmail = { status: "sending" | "off" | "held" | "unchanged"; to: string };

/* ── Status ─────────────────────────────────────────────────────────────────────────────────────── */

export const STATUS_LABEL: Record<RequestStatus, string> = {
  submitted: "Received",
  in_review: "In review",
  accepted: "Accepted",
  live: "Miners competing",
  improved: "Faster engine ready",
  deployed: "Deployed",
  declined: "Closed",
  withdrawn: "Withdrawn",
};

export const STATUS_MESSAGE: Partial<Record<RequestStatus, string>> = {
  submitted: "We have your request and will review it shortly.",
  in_review: "We're reviewing your setup.",
  accepted: "Accepted. We're preparing your profile.",
  live: "Your profile is live. Miners are competing to make it faster.",
  improved: "A verified faster engine is ready for your setup.",
  deployed: "The faster engine is running on your GPUs.",
  withdrawn: "You withdrew this request.",
};

/** The progress order every stepper follows. */
export const STEPS: RequestStatus[] = ["submitted", "in_review", "accepted", "live", "improved", "deployed"];

export function stepIndex(status: RequestStatus): number {
  return STEPS.indexOf(status);
}

export function isClosed(status: RequestStatus): boolean {
  return status === "declined" || status === "withdrawn";
}

/** The furthest step a closed request reached, read from its history. */
export function reachedIndex(status: RequestStatus, events?: RequestEvent[]): number {
  if (!isClosed(status)) return stepIndex(status);
  if (!events) return -1;
  return events.reduce((max, e) => Math.max(max, stepIndex(e.status)), -1);
}

/* ── Calls ───────────────────────────────────────────────────────────────────────────────────────── */

export function isUpcoming(b: Booking): boolean {
  return b.status === "booked" && new Date(b.ends_at).getTime() > Date.now();
}

/** Clients can move or cancel a call until one hour before it starts; the API says so in can_change. */
export function isChangeable(b: Booking): boolean {
  if (typeof b.can_change === "boolean") return b.can_change;
  return b.status === "booked" && new Date(b.starts_at).getTime() - Date.now() > 3_600_000;
}

/** Keeps slots inside the booking horizon, counted from now. */
export function withinDays<T extends { starts_at: string }>(items: T[], days: number): T[] {
  const end = Date.now() + days * 86_400_000;
  return items.filter((s) => new Date(s.starts_at).getTime() <= end);
}

/* ── Labels ─────────────────────────────────────────────────────────────────────────────────────── */

export function labelOf(list: Option[] | undefined, id: string | undefined | null): string {
  if (!id) return "";
  return list?.find((o) => o.id === id)?.label ?? id;
}

export function gpuText(setup: Setup, options?: Options): string {
  const label = setup.gpu.model === "other" ? setup.gpu.other || "Other GPU" : labelOf(options?.gpus, setup.gpu.model);
  return `${setup.gpu.count.toLocaleString("en-US")} × ${label}`;
}

export function engineText(setup: Setup, options?: Options): string {
  const label =
    setup.engine.name === "other" ? setup.engine.other || "Other engine" : labelOf(options?.engines, setup.engine.name);
  return setup.engine.version ? `${label} ${setup.engine.version}` : label;
}

export function initials(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "·";
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1][0] ?? "") : "";
  return (first + last).toUpperCase();
}

export function firstName(name: string | null | undefined): string {
  return (name ?? "").trim().split(/\s+/)[0] || "there";
}

export function num(n: number | null | undefined): string {
  return n === null || n === undefined ? "—" : n.toLocaleString("en-US");
}

/** "+9.1%" */
export function pct(gain: number | null | undefined): string {
  if (gain === null || gain === undefined) return "—";
  return `${gain >= 0 ? "+" : ""}${gain.toFixed(1)}%`;
}

/** "8 Dec 2026", in UTC so the server and the browser agree. */
export function shortDate(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(
    d,
  );
}

/* ── Matching (an early hint in the browser; the API decides) ───────────────────────────────────── */

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export function modelMatches(a: string, b: string): boolean {
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  if (!x || !y) return false;
  const lx = x.split("/").pop() ?? x;
  const ly = y.split("/").pop() ?? y;
  return x === y || lx === ly;
}

export function matchProfile(
  setup: { gpu?: { model?: string }; model?: { name?: string }; engine?: { name?: string } },
  options: Options,
): ProfileLive | null {
  const gpu = setup.gpu?.model;
  const model = setup.model?.name;
  const engine = setup.engine?.name;
  if (!gpu || gpu === "other" || !model || !engine || engine === "other") return null;
  const gpuLabel = norm(labelOf(options.gpus, gpu).replace(/\s*\d+\s*GB$/i, ""));
  const engineLabel = norm(labelOf(options.engines, engine));
  for (const p of options.open_profiles) {
    const gpuOk = p.match ? p.match.gpu === gpu : norm(p.hardware).includes(gpuLabel);
    const engineOk = p.match ? p.match.engine === engine : norm(p.engine).startsWith(engineLabel);
    if (gpuOk && engineOk && modelMatches(model, p.match?.model ?? p.model)) return p;
  }
  return null;
}

/* ── Passwords ──────────────────────────────────────────────────────────────────────────────────── */

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 200;

export type Strength = { score: 0 | 1 | 2 | 3 | 4; label: string };

/** A simple, honest meter: length first, then variety. The API only enforces 10–200 characters. */
export function passwordStrength(pw: string, email?: string): Strength {
  if (!pw) return { score: 0, label: "" };
  if (email && pw.trim().toLowerCase() === email.trim().toLowerCase()) return { score: 1, label: "Same as your email" };
  if (pw.length < PASSWORD_MIN) return { score: 1, label: `${PASSWORD_MIN - pw.length} more characters` };
  let variety = 0;
  if (/[a-z]/.test(pw)) variety++;
  if (/[A-Z]/.test(pw)) variety++;
  if (/\d/.test(pw)) variety++;
  if (/[^A-Za-z0-9]/.test(pw)) variety++;
  const long = pw.length >= 16;
  if (long && variety >= 2) return { score: 4, label: "Strong" };
  if (pw.length >= 12 && variety >= 3) return { score: 4, label: "Strong" };
  if (variety >= 2 || long) return { score: 3, label: "Good" };
  return { score: 2, label: "Fair" };
}

export function passwordProblem(pw: string, email?: string): string | null {
  if (!pw) return "Choose a password.";
  if (pw.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (pw.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`;
  if (email && pw.trim().toLowerCase() === email.trim().toLowerCase())
    return "Choose a password that differs from your email.";
  return null;
}

export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/* ── Form state shared by every server action ───────────────────────────────────────────────────── */

/** An invitation or sign-in link, as its page shows it. `has_password`: the link sets a new password. */
export type Invite = { email: string; name: string; company: string; has_password?: boolean };

export type FormState = {
  status: "idle" | "ok" | "error";
  /** A sentence for the whole form. */
  message?: string;
  code?: string;
  /** Field name → message. */
  fields?: Record<string, string>;
  /** Changes on every answer, so effects that move focus or show a toast run again. */
  at?: number;
  data?: Record<string, unknown>;
};

export const IDLE: FormState = { status: "idle" };

/** The savings estimate: a live profile's measured gain applied to the client's own GPUs and their own price.
 *  Plain functions with type-only imports, so the page, the browser and the unit tests (node --test) share them.
 *
 *  The gain is the profile's measured capacity gain: the current champion's qualified serving capacity over the
 *  tuned baseline's, on one GPU of the profile's type with its pinned model and engine. Serving the same traffic
 *  then takes 1 / (1 + gain) of the GPU time, so the share saved is 1 − 1 / (1 + gain). */

import type { ProfileLive } from "./portal-types";

/** 24/7 in an average month: 365 × 24 ÷ 12. */
export const HOURS_24_7 = 730;
/** The longest month: 31 × 24. */
export const MAX_HOURS = 744;
export const MAX_GPUS = 100_000;
export const MAX_PRICE = 1_000_000;
export const MAX_MODEL = 200;
export const MAX_NAME = 80;
/** A target improvement, in whole percent of extra capacity: the request form takes the same range. */
export const TARGET_MIN = 5;
export const TARGET_MAX = 300;

/** Hours a month for a GPU kept busy so many hours a day, as whole hours. */
export const hoursFor = (perDay: number) => Math.round((365 * perDay) / 12);

export const CURRENCIES = ["USD", "EUR", "GBP", "CHF", "CAD", "AUD", "SGD", "JPY"] as const;
export type Currency = (typeof CURRENCIES)[number];

/** The calculator's working copy: strings for every box, so half-typed numbers survive. */
export type EstimateInput = {
  gpu: string;
  gpuOther: string;
  count: string;
  model: string;
  engine: string;
  engineOther: string;
  price: string;
  currency: Currency;
  hours: string;
  /** the client's own target: extra capacity on the same GPUs, in whole percent */
  target: string;
};

export const EMPTY_INPUT: EstimateInput = {
  gpu: "",
  gpuOther: "",
  count: "1",
  model: "",
  engine: "",
  engineOther: "",
  price: "",
  currency: "USD",
  hours: String(HOURS_24_7),
  target: "",
};

/* ── Reading what was typed ─────────────────────────────────────────────────────────────────────── */

const count = (s: string, c: string) => s.split(c).length - 1;

/** A price as people type it: "3", "3.50", "3,50", "1,234.5", "1.234,5", "1 234,50", "$3.00", "3 €/h".
 *  Empty gives null; anything else that is not a plain non-negative number gives NaN. A lone separator
 *  followed by exactly three digits ("1,500") is read with the browser's own decimal mark (`decimal`). */
export function parseAmount(text: string, decimal: "." | "," = "."): number | null {
  const t = (text ?? "").trim();
  if (!t) return null;
  const first = t.search(/[\d.,]/);
  if (first < 0 || /[-−]/.test(t.slice(0, first))) return NaN;
  let s = t.replace(/[\s  '’_]/g, "");
  s = s.replace(/^[^\d.,]+/, "").replace(/[^\d.,]+$/, "");
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return NaN;
  const dots = count(s, ".");
  const commas = count(s, ",");
  let plain: string;
  if (dots && commas) {
    const mark = s.lastIndexOf(".") > s.lastIndexOf(",") ? "." : ",";
    const group = mark === "." ? "," : ".";
    if (count(s, mark) > 1 || s.indexOf(group) > s.indexOf(mark)) return NaN;
    plain = s.split(group).join("").replace(mark, ".");
  } else if (dots + commas > 1) {
    // several of one mark: only grouping makes sense ("1,234,567")
    if (!/^\d{1,3}([.,]\d{3})+$/.test(s)) return NaN;
    plain = s.replace(/[.,]/g, "");
  } else if (dots + commas === 1) {
    const mark = dots ? "." : ",";
    const grouping = mark !== decimal && /^[1-9]\d{0,2}[.,]\d{3}$/.test(s);
    plain = grouping ? s.replace(mark, "") : s.replace(mark, ".");
  } else {
    plain = s;
  }
  if (plain.startsWith(".")) plain = `0${plain}`;
  if (plain.endsWith(".")) plain = plain.slice(0, -1);
  const v = Number(plain);
  return Number.isFinite(v) ? v : NaN;
}

/** A whole number from a box that keeps digits only; empty gives null. */
export function parseWhole(text: string): number | null {
  const s = (text ?? "").replace(/[\s,._'’]/g, "");
  if (!s) return null;
  if (!/^\d+$/.test(s)) return NaN;
  return Number(s);
}

/** The browser's decimal mark, for reading a lone "1,500" the way the person meant it. */
export function decimalMark(locale?: string): "." | "," {
  try {
    const part = new Intl.NumberFormat(locale).formatToParts(1.5).find((p) => p.type === "decimal");
    return part?.value === "," ? "," : ".";
  } catch {
    return ".";
  }
}

export type Problems = Partial<Record<"count" | "price" | "hours" | "model" | "gpuOther" | "engineOther", string>>;

/** What to fix before the numbers can be worked out. An empty price is fine: the estimate then shows GPU time. */
export function problems(input: EstimateInput, decimal: "." | "," = "."): Problems {
  const out: Problems = {};
  const n = parseWhole(input.count);
  if (n === null) out.count = "Enter how many GPUs serve this model.";
  else if (!Number.isInteger(n) || n < 1 || n > MAX_GPUS) out.count = "Enter a whole number from 1 to 100,000.";
  const price = parseAmount(input.price, decimal);
  if (price !== null) {
    if (Number.isNaN(price)) out.price = "Enter the price as a number.";
    else if (price <= 0) out.price = "Enter a price above 0, or leave it empty.";
    else if (price > MAX_PRICE) out.price = "Enter a price up to 1,000,000 per GPU-hour.";
  }
  const h = parseWhole(input.hours);
  if (h === null) out.hours = "Enter the hours a month, or choose 24/7.";
  else if (!Number.isInteger(h) || h < 1 || h > MAX_HOURS) out.hours = "Enter whole hours from 1 to 744 (a 31-day month).";
  if (input.model.trim().length > MAX_MODEL) out.model = "Use at most 200 characters.";
  if (input.gpuOther.trim().length > MAX_NAME) out.gpuOther = "Use at most 80 characters.";
  if (input.engineOther.trim().length > MAX_NAME) out.engineOther = "Use at most 80 characters.";
  return out;
}

/* ── Matching a measured profile (the same rule the client API applies to a request) ───────────────── */

const alnum = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** A GPU's name without the vendor, the memory size or a note in brackets: "NVIDIA H100 PCIe 80GB (whole device)"
 *  and "H100 PCIe 80GB" both give "h100pcie". */
export function gpuBase(name: string): string {
  let s = (name ?? "").replace(/\(.*?\)/g, " ");
  s = s.replace(/\bnvidia\b/gi, " ");
  s = s.replace(/\b\d+\s*gb\b/gi, " ");
  return alnum(s);
}

/** The model by its repository id or the last part of it, case aside: "Qwen/Qwen3.8-27B-FP8" or "qwen3.8-27b-fp8". */
export function modelMatches(name: string, repo: string): boolean {
  const n = (name ?? "").trim().toLowerCase();
  const r = (repo ?? "").trim().toLowerCase();
  if (!n || !r) return false;
  return n === r || n === (r.split("/").pop() ?? r);
}

/** True once GPU, model and engine are all named. */
export function setupComplete(input: EstimateInput): boolean {
  if (!input.gpu || (input.gpu === "other" && input.gpuOther.trim().length < 2)) return false;
  if (input.model.trim().length < 2 || input.model.trim().length > MAX_MODEL) return false;
  if (!input.engine || (input.engine === "other" && input.engineOther.trim().length < 2)) return false;
  return true;
}

export type Part = "gpu" | "model" | "engine";

/** Which of GPU, model and engine differ from what the profile pins. A profile without its form ids never
 *  matches: no number is shown without a sure match. */
export function differences(input: EstimateInput, p: ProfileLive): Part[] {
  const out: Part[] = [];
  const pins = p.match;
  const gpuOk = !pins
    ? false
    : input.gpu === "other"
      ? gpuBase(input.gpuOther) !== "" && gpuBase(input.gpuOther) === gpuBase(p.hardware)
      : Boolean(pins.gpu) && input.gpu === pins.gpu;
  if (!gpuOk) out.push("gpu");
  if (!modelMatches(input.model, pins?.model ?? p.model)) out.push("model");
  if (!pins?.engine || input.engine === "other" || input.engine !== pins.engine) out.push("engine");
  return out;
}

/** A gain that can carry an estimate: measured, finite and above zero. */
export function measuredGain(p: ProfileLive | null | undefined): number | null {
  const g = p?.gain_pct;
  if (g === null || g === undefined || !Number.isFinite(g) || g <= 0) return null;
  if (!p?.baseline_rps || !p?.champion_rps) return null;
  return g / 100;
}

export type Match =
  /** GPU, model or engine still missing */
  | { kind: "incomplete" }
  /** a live profile pins this setup and has a measured gain */
  | { kind: "measured"; profile: ProfileLive; gain: number }
  /** a live profile pins this setup; its first faster engine is still to be verified */
  | { kind: "competing"; profile: ProfileLive }
  /** no live profile pins this setup yet */
  | { kind: "unmeasured" };

/** The first live profile that pins this GPU, model and engine, in the API's order (as a request would match). */
export function matchSetup(input: EstimateInput, profiles: ProfileLive[] | null | undefined): Match {
  if (!setupComplete(input)) return { kind: "incomplete" };
  const profile = (profiles ?? []).find((p) => differences(input, p).length === 0);
  if (!profile) return { kind: "unmeasured" };
  const gain = measuredGain(profile);
  return gain === null ? { kind: "competing", profile } : { kind: "measured", profile, gain };
}

/* ── The arithmetic ─────────────────────────────────────────────────────────────────────────────── */

/** The share of GPU time a target saves, for a sentence: 25 → "20%", 10 → "9.1%", 50 → "33.3%". */
export function lessTime(targetPct: number): string {
  const share = savedShare(targetPct / 100) * 100;
  return `${Number(share.toFixed(1)).toLocaleString("en-US")}%`;
}

/** The share of GPU time the same traffic no longer needs: 1 − 1 / (1 + gain). */
export function savedShare(gain: number): number {
  if (!Number.isFinite(gain) || gain <= 0) return 0;
  return 1 - 1 / (1 + gain);
}

export type Estimate = {
  gain: number;
  share: number;
  gpus: number;
  hours: number;
  /** GPU-hours a month today */
  gpuHours: number;
  /** GPU-hours a month the same traffic no longer needs */
  gpuHoursSaved: number;
  /** the same traffic in GPUs' worth of time: gpus / (1 + gain) */
  gpusNeeded: number;
  /** or keep every GPU: the extra traffic they take, in today's GPUs */
  extraGpus: number;
  /** null without a price */
  price: number | null;
  costMonth: number | null;
  savingMonth: number | null;
  savingYear: number | null;
};

export function estimate({
  gain,
  gpus,
  hours,
  price,
}: {
  gain: number;
  gpus: number;
  hours: number;
  price: number | null;
}): Estimate {
  const share = savedShare(gain);
  const gpuHours = gpus * hours;
  const costMonth = price === null ? null : gpuHours * price;
  const savingMonth = costMonth === null ? null : costMonth * share;
  return {
    gain,
    share,
    gpus,
    hours,
    gpuHours,
    gpuHoursSaved: gpuHours * share,
    gpusNeeded: gpus / (1 + gain),
    extraGpus: gpus * gain,
    price,
    costMonth,
    savingMonth,
    savingYear: savingMonth === null ? null : savingMonth * 12,
  };
}

/** The numbers ready for the estimate, or null while something needs fixing. */
export function numbers(
  input: EstimateInput,
  decimal: "." | "," = ".",
): { gpus: number; hours: number; price: number | null } | null {
  const p = problems(input, decimal);
  if (p.count || p.hours || p.price) return null;
  return {
    gpus: parseWhole(input.count) as number,
    hours: parseWhole(input.hours) as number,
    price: parseAmount(input.price, decimal),
  };
}

/* ── Showing numbers ────────────────────────────────────────────────────────────────────────────── */

const fractionDigits = (currency: string, locale: string) => {
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
};

/** Money for a headline: "$1,461", "$83.42" below 100, "$12.3M" from ten million, "< $0.01" for a sliver. */
export function money(value: number | null | undefined, currency: string, locale = "en-US"): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const digits = fractionDigits(currency, locale);
  const base = { style: "currency" as const, currency };
  const abs = Math.abs(value);
  if (abs === 0) return new Intl.NumberFormat(locale, { ...base, maximumFractionDigits: 0 }).format(0);
  const smallest = 10 ** -digits;
  if (abs < smallest) return `< ${new Intl.NumberFormat(locale, base).format(smallest)}`;
  if (abs < 100 && digits > 0) return new Intl.NumberFormat(locale, base).format(value);
  if (abs < 10_000_000)
    return new Intl.NumberFormat(locale, { ...base, minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(
      value,
    );
  return new Intl.NumberFormat(locale, { ...base, notation: "compact", maximumSignificantDigits: 3 }).format(value);
}

/** A price per GPU-hour as typed, to the cent or finer: "$3.00", "$0.125", "¥450". */
export function unitPrice(value: number | null | undefined, currency: string, locale = "en-US"): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const digits = fractionDigits(currency, locale);
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: Math.max(digits, 4),
  }).format(value);
}

/** A plain quantity: whole numbers grouped, `places` decimals below 100, compact from ten million. */
export function quantity(value: number | null | undefined, places = 0, locale = "en-US"): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  if (abs >= 10_000_000)
    return new Intl.NumberFormat(locale, { notation: "compact", maximumSignificantDigits: 3 }).format(value);
  const digits = abs < 100 ? places : 0;
  return new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
}

/** A share as a percentage with one decimal: 0.0834 → "8.3%". */
export function percent(share: number | null | undefined, locale = "en-US"): string {
  if (share === null || share === undefined || !Number.isFinite(share)) return "—";
  return new Intl.NumberFormat(locale, {
    style: "percent",
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(share);
}

/** The currency's sign on its own, for the price box: "$", "€", "CHF". */
export function currencySign(currency: string, locale = "en-US"): string {
  try {
    return (
      new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "narrowSymbol" })
        .formatToParts(0)
        .find((p) => p.type === "currency")?.value ?? currency
    );
  } catch {
    return currency;
  }
}

/* ── The link: every input lives in the address, so an estimate can be shared or bookmarked ───────── */

const KEYS: [keyof EstimateInput, string][] = [
  ["gpu", "gpu"],
  ["gpuOther", "gpu_name"],
  ["count", "gpus"],
  ["model", "model"],
  ["engine", "engine"],
  ["engineOther", "engine_name"],
  ["price", "price"],
  ["currency", "currency"],
  ["hours", "hours"],
  ["target", "target"],
];

/** Every query key the estimate owns. */
export const QUERY_KEYS = KEYS.map(([, k]) => k);

type QueryLike = URLSearchParams | Record<string, string | string[] | undefined>;

const read = (q: QueryLike, key: string): string | undefined => {
  const v = q instanceof URLSearchParams ? (q.get(key) ?? undefined) : q[key];
  return Array.isArray(v) ? v[0] : v;
};

/** Reads an estimate from the address, keeping only sane values. Unknown GPU or engine ids are left to the page,
 *  which knows the form's choices. */
export function fromQuery(q: QueryLike): Partial<EstimateInput> {
  const out: Partial<EstimateInput> = {};
  for (const [field, key] of KEYS) {
    const raw = read(q, key);
    if (raw === undefined) continue;
    const v = raw.trim();
    if (!v) continue;
    if (field === "currency") {
      const c = v.toUpperCase();
      if ((CURRENCIES as readonly string[]).includes(c)) out.currency = c as Currency;
    } else if (field === "count" || field === "hours" || field === "target") {
      const n = parseWhole(v);
      if (n !== null && Number.isInteger(n)) out[field] = String(n);
    } else if (field === "price") {
      const n = parseAmount(v, ".");
      if (n !== null && Number.isFinite(n) && n > 0) out.price = String(n);
    } else if (field === "gpu" || field === "engine") {
      if (/^[a-z0-9_]{1,40}$/.test(v)) out[field] = v;
    } else {
      out[field] = v.slice(0, field === "model" ? MAX_MODEL : MAX_NAME);
    }
  }
  return out;
}

/** The address for an estimate: only what differs from an empty one, in a fixed order. */
export function toQuery(input: EstimateInput, decimal: "." | "," = "."): string {
  const q = new URLSearchParams();
  for (const [field, key] of KEYS) {
    let v = String(input[field] ?? "").trim();
    if (field === "gpuOther" && input.gpu !== "other") continue;
    if (field === "engineOther" && input.engine !== "other") continue;
    if (field === "price" && v) {
      const n = parseAmount(v, decimal);
      if (n === null || !Number.isFinite(n) || n <= 0) continue;
      v = String(n);
    }
    if (!v || v === String(EMPTY_INPUT[field])) continue;
    q.set(key, v);
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** The new-request form, filled in with this setup and target (GPUs, model, engine, target; never the price). */
export function requestHref(input: EstimateInput): string {
  const setup: EstimateInput = { ...input, price: "", currency: EMPTY_INPUT.currency, hours: EMPTY_INPUT.hours };
  const query = toQuery(setup);
  return `/portal/requests/new${query}${query ? "&" : "?"}from=estimate`;
}

/** True when the address names any part of a setup (GPU, model or engine). */
export function hasSetup(partial: Partial<EstimateInput>): boolean {
  return Boolean(partial.gpu || partial.model || partial.engine);
}

/** The Savings link for a request's setup and target; `request` gives the page its way back to that request. */
export function estimateHref(
  setup: {
    gpu: { model: string; other?: string | null; count: number };
    model: { name: string };
    engine: { name: string; other?: string | null };
  },
  request?: string,
  target?: number | null,
): string {
  const input: EstimateInput = {
    ...EMPTY_INPUT,
    gpu: setup.gpu.model,
    gpuOther: setup.gpu.other ?? "",
    count: String(setup.gpu.count),
    model: setup.model.name,
    engine: setup.engine.name,
    engineOther: setup.engine.other ?? "",
    target: target ? String(target) : "",
  };
  const query = toQuery(input);
  const back = request ? `${query ? "&" : "?"}request=${encodeURIComponent(request)}` : "";
  return `/portal/estimate${query}${back}`;
}

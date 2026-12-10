/** The client portal's door to the client API. Server only: the API address, the proxy key and the session
 *  token stay on the server. Pages call these in server components; mutations go through app/portal/actions.ts. */

import "server-only";

import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { API_ORIGIN } from "./api";
import {
  isUpcoming,
  type Account,
  type Booking,
  type BookingSettings,
  type Options,
  type RequestDetail,
  type RequestSummary,
  type Session,
  type Slot,
} from "./portal-types";

export const SESSION_COOKIE = "rs_client";
const THIRTY_DAYS = 60 * 60 * 24 * 30;

export class PortalError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    /** invalid_input: field name → message, from the API's fields list. */
    public fields?: Record<string, string>,
    /** too_many_attempts: seconds until the next try. */
    public retryAfter?: number,
  ) {
    super(message);
  }
}

type ApiErrorBody = {
  code?: string;
  message?: string;
  fields?: { field: string; message: string }[];
  retry_after_s?: number;
};

export async function sessionToken(): Promise<string | null> {
  return (await cookies()).get(SESSION_COOKIE)?.value ?? null;
}

/** The end user's address and browser, passed on so the API can rate-limit sign-in fairly. */
async function forwarded(): Promise<Record<string, string>> {
  const h = await headers();
  const out: Record<string, string> = {};
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || "";
  if (ip) out["x-ramspan-client-ip"] = ip;
  const ua = h.get("user-agent");
  if (ua) out["user-agent"] = ua;
  return out;
}

type CallOptions = { body?: unknown; session?: boolean | string };

export async function clientApi<T>(method: "GET" | "POST", path: string, opts: CallOptions = {}): Promise<T> {
  // Only these headers go to the API. In particular no Origin header: the API refuses browser origins on
  // the client door, and these calls come from the site's server.
  const h: Record<string, string> = { accept: "application/json", ...(await forwarded()) };
  if (process.env.RAMSPAN_PROXY_KEY) h["x-ramspan-proxy-key"] = process.env.RAMSPAN_PROXY_KEY;
  const token = typeof opts.session === "string" ? opts.session : opts.session === false ? null : await sessionToken();
  if (token) h["x-ramspan-client-session"] = token;
  if (opts.body !== undefined) h["content-type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(`${API_ORIGIN}/v1/client${path}`, {
      method,
      headers: h,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      cache: "no-store",
    });
  } catch {
    throw new PortalError(503, "unreachable", "The client service is taking a moment to answer. Try again shortly.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = (data as { error?: ApiErrorBody }).error;
    const fields = e?.fields?.length
      ? Object.fromEntries(e.fields.map((f) => [f.field.split(".").pop() ?? f.field, sentence(f.message)]))
      : undefined;
    throw new PortalError(
      res.status,
      e?.code ?? (res.status >= 500 ? "unreachable" : "error"),
      e?.message ?? "The client service is taking a moment to answer. Try again shortly.",
      fields,
      typeof e?.retry_after_s === "number" ? e.retry_after_s : undefined,
    );
  }
  return data as T;
}

/** "enter a valid email address" → "Enter a valid email address." */
function sentence(text: string): string {
  const t = text.trim();
  if (!t) return t;
  const s = t[0].toUpperCase() + t.slice(1);
  return /[.!?]$/.test(s) ? s : `${s}.`;
}

/* ── Session ─────────────────────────────────────────────────────────────────────────────────────── */

export async function setSession(session: Session): Promise<void> {
  const expires = new Date(session.expires_at);
  (await cookies()).set(SESSION_COOKIE, session.token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: Number.isNaN(expires.getTime())
      ? THIRTY_DAYS
      : Math.max(60, Math.min(THIRTY_DAYS, Math.round((expires.getTime() - Date.now()) / 1000))),
  });
}

export async function clearSession(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}

/** The signed-in account, or null. Read once per request, shared by the header and the page. */
export const currentAccount = cache(async (): Promise<Account | null> => {
  if (!(await sessionToken())) return null;
  try {
    return (await clientApi<{ account: Account }>("GET", "/me")).account;
  } catch {
    return null;
  }
});

/** The way out when the API says the session is over: a route handler clears the cookie, then shows sign-in. */
export function sessionEndedPath(next: string, reason: "ended" | "paused" = "ended"): string {
  return `/portal/session/end?next=${encodeURIComponent(next)}&reason=${reason}`;
}

/** For pages that need a client: sends everyone else to sign in, then back here. */
export async function requireAccount(next: string): Promise<Account> {
  const account = await currentAccount();
  if (!account) {
    if (await sessionToken()) {
      const state = await accountState();
      if (state) redirect(sessionEndedPath(next, state));
      // the service did not answer: keep the session and let the portal's error page offer a retry
      throw new PortalError(503, "unreachable", "The client service is taking a moment to answer.");
    }
    redirect(`/portal/signin?next=${encodeURIComponent(next)}`);
  }
  return account;
}

/** Why a stored session no longer opens the portal: on hold, or simply over. */
const accountState = cache(async (): Promise<"paused" | "ended" | null> => {
  try {
    await clientApi("GET", "/me");
    return null;
  } catch (e) {
    if (e instanceof PortalError && e.code === "account_disabled") return "paused";
    if (e instanceof PortalError && e.code === "signed_out") return "ended";
    return null;
  }
});

/** Reads that end in a sign-in page when the session has ended in the meantime. Only signed_out ends a
 *  session; account_disabled means the account is on hold. */
async function signedIn<T>(next: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof PortalError && e.code === "signed_out") redirect(sessionEndedPath(next, "ended"));
    if (e instanceof PortalError && e.code === "account_disabled") redirect(sessionEndedPath(next, "paused"));
    throw e;
  }
}

/* ── Reads ───────────────────────────────────────────────────────────────────────────────────────── */

export const getOptions = cache(async (): Promise<Options | null> => {
  try {
    return await clientApi<Options>("GET", "/options", { session: false });
  } catch {
    return null;
  }
});

export async function listRequests(next = "/portal"): Promise<RequestSummary[]> {
  return signedIn(next, async () => (await clientApi<{ requests: RequestSummary[] }>("GET", "/requests")).requests);
}

/** One request; an unknown id (or someone else's) shows the portal's not-found page. */
export async function getRequest(id: string): Promise<RequestDetail> {
  return signedIn(`/portal/requests/${id}`, async () => {
    try {
      return (await clientApi<{ request: RequestDetail }>("GET", `/requests/${encodeURIComponent(id)}`)).request;
    } catch (e) {
      if (e instanceof PortalError && e.status === 404) notFound();
      throw e;
    }
  });
}

export async function listBookings(next = "/portal/calls"): Promise<Booking[]> {
  return signedIn(next, async () => (await clientApi<{ bookings: Booking[] }>("GET", "/bookings")).bookings);
}

/** Open call times from today across the calendar's whole horizon (the API's default). */
export async function getSlots(): Promise<{ settings: BookingSettings; slots: Slot[] }> {
  const from = new Date().toISOString().slice(0, 10);
  return clientApi("GET", `/booking?from=${from}`, { session: false });
}

export async function getInvite(token: string): Promise<{ email: string; name: string; company: string } | null> {
  try {
    return await clientApi("GET", `/invites/${encodeURIComponent(token)}`, { session: false });
  } catch (e) {
    if (e instanceof PortalError && (e.status === 410 || e.status === 404)) return null;
    throw e;
  }
}

/** Runs a read; a client-service answer that is not a success becomes null, so the page can show a calm
 *  state. Redirects and other errors pass through. */
export async function attempt<T>(work: Promise<T>): Promise<T | null> {
  try {
    return await work;
  } catch (e) {
    if (e instanceof PortalError) return null;
    throw e;
  }
}

/** Upcoming first, in time order: the API's own order, kept explicit here. */
export function upcoming(bookings: Booking[]): Booking[] {
  return bookings.filter(isUpcoming).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
}

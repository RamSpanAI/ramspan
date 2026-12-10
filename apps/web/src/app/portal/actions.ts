"use server";

import { clearSession, clientApi, PortalError, sessionToken, setSession } from "@/lib/portal-api";
import {
  EMAIL_RE,
  passwordProblem,
  type Account,
  type Booking,
  type CallEmail,
  type FormState,
  type HelpDelivery,
  type RequestDetail,
  type Session,
  type Setup,
} from "@/lib/portal-types";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";

const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

/** Only paths inside the portal are followed after sign-in. */
function safeNext(value: string, fallback: string): string {
  return value.startsWith("/portal") && !value.startsWith("//") ? value : fallback;
}

function minutes(seconds: number): string {
  const m = Math.max(1, Math.ceil(seconds / 60));
  return m === 1 ? "1 minute" : `${m} minutes`;
}

/**
 * Turns an API refusal into form state. `fields` are this form's own inline messages for the error; when
 * they say everything, the form shows no extra banner. Only signed_out ends a session: the cookie goes and
 * the client signs in again, then returns to `back`.
 */
async function failed(e: unknown, fields?: Record<string, string>, back?: string): Promise<FormState> {
  if (e instanceof PortalError) {
    if (e.code === "signed_out") {
      await clearSession();
      redirect(`/portal/signin?ended=1${back ? `&next=${encodeURIComponent(back)}` : ""}`);
    }
    if (fields) return { status: "error", code: e.code, fields, at: Date.now() };
    if (e.code === "invalid_input" && e.fields) {
      return {
        status: "error",
        code: e.code,
        message: "Check the fields marked below.",
        fields: e.fields,
        at: Date.now(),
      };
    }
    if (e.code === "too_many_attempts") {
      const wait = e.retryAfter ? `Try again in ${minutes(e.retryAfter)}.` : e.message;
      return { status: "error", code: e.code, message: wait, at: Date.now() };
    }
    return { status: "error", code: e.code, message: e.message, at: Date.now() };
  }
  return {
    status: "error",
    code: "unreachable",
    message: "Something interrupted the request. Try again in a moment.",
    at: Date.now(),
  };
}

/** Client-side style checks that failed on the server too: inline messages only. */
function invalid(fields: Record<string, string>): FormState {
  return { status: "error", code: "invalid_input", fields, at: Date.now() };
}

/* ── Sign up, sign in, invites ───────────────────────────────────────────────────────────────────── */

export async function signUpAction(_: FormState, form: FormData): Promise<FormState> {
  const name = text(form, "name");
  const email = text(form, "email");
  const company = text(form, "company");
  const job_title = text(form, "job_title");
  const password = String(form.get("password") ?? "");
  const fields: Record<string, string> = {};
  if (name.length < 2) fields.name = "Enter your full name.";
  if (!EMAIL_RE.test(email)) fields.email = "Enter a work email like name@company.com.";
  if (company.length < 2) fields.company = "Enter your company name.";
  const pw = passwordProblem(password, email);
  if (pw) fields.password = pw;
  if (Object.keys(fields).length) return invalid(fields);
  try {
    const out = await clientApi<{ session: Session; account: Account }>("POST", "/signup", {
      session: false,
      body: { name, email, company, job_title: job_title || undefined, password },
    });
    await setSession(out.session);
  } catch (e) {
    if (e instanceof PortalError && e.code === "email_taken")
      return await failed(e, { email: "An account with this email exists." });
    if (e instanceof PortalError && e.code === "weak_password") return await failed(e, { password: e.message });
    return await failed(e);
  }
  redirect(safeNext(text(form, "next"), "/portal/welcome"));
}

export async function signInAction(_: FormState, form: FormData): Promise<FormState> {
  const email = text(form, "email");
  const password = String(form.get("password") ?? "");
  const fields: Record<string, string> = {};
  if (!EMAIL_RE.test(email)) fields.email = "Enter the email you signed up with.";
  if (!password) fields.password = "Enter your password.";
  if (Object.keys(fields).length) return invalid(fields);
  try {
    const out = await clientApi<{ session: Session; account: Account }>("POST", "/signin", {
      session: false,
      body: { email, password },
    });
    await setSession(out.session);
  } catch (e) {
    if (e instanceof PortalError && e.code === "bad_credentials")
      return {
        status: "error",
        code: e.code,
        message: "That email and password don't match. Check both and try again.",
        fields: { password: "Check your password." },
        at: Date.now(),
      };
    return await failed(e);
  }
  redirect(safeNext(text(form, "next"), "/portal"));
}

export async function signOutAction(): Promise<void> {
  if (await sessionToken()) {
    try {
      await clientApi("POST", "/signout");
    } catch {
      /* the cookie goes either way */
    }
  }
  await clearSession();
  redirect("/portal?signed_out=1");
}

/** Asks for a new sign-in link. The answer reads the same for every address, so nobody learns which have accounts. */
export async function passwordHelpAction(_: FormState, form: FormData): Promise<FormState> {
  const email = text(form, "email");
  if (!EMAIL_RE.test(email)) return invalid({ email: "Enter the email you signed up with." });
  let delivery: HelpDelivery = "team";
  try {
    const out = await clientApi<{ ok: boolean; delivery?: HelpDelivery }>("POST", "/password-help", {
      session: false,
      body: { email },
    });
    delivery = out.delivery === "email" ? "email" : "team";
  } catch (e) {
    if (e instanceof PortalError && e.code === "too_many_attempts") {
      const wait = e.retryAfter ? `Try again in ${minutes(e.retryAfter)}.` : e.message;
      return {
        status: "error",
        code: e.code,
        message: `We already have a few requests for this email. ${wait}`,
        at: Date.now(),
      };
    }
    return await failed(e);
  }
  return { status: "ok", data: { email, delivery }, at: Date.now() };
}

export async function acceptInviteAction(token: string, _: FormState, form: FormData): Promise<FormState> {
  const password = String(form.get("password") ?? "");
  const email = text(form, "email");
  const reset = text(form, "reset") === "1";
  const pw = passwordProblem(password, email);
  if (pw) return invalid({ password: pw });
  try {
    const out = await clientApi<{ session: Session; account: Account }>(
      "POST",
      `/invites/${encodeURIComponent(token)}/accept`,
      { session: false, body: { password } },
    );
    await setSession(out.session);
  } catch (e) {
    if (e instanceof PortalError && e.code === "weak_password") return await failed(e, { password: e.message });
    return await failed(e);
  }
  redirect(reset ? "/portal?flash=password" : "/portal/welcome");
}

/* ── Account ─────────────────────────────────────────────────────────────────────────────────────── */

export async function saveProfileAction(_: FormState, form: FormData): Promise<FormState> {
  const name = text(form, "name");
  const company = text(form, "company");
  const fields: Record<string, string> = {};
  if (name.length < 2) fields.name = "Enter your full name.";
  if (company.length < 2) fields.company = "Enter your company name.";
  if (Object.keys(fields).length) return invalid(fields);
  try {
    await clientApi("POST", "/me", {
      body: { name, company, job_title: text(form, "job_title"), phone: text(form, "phone") },
    });
  } catch (e) {
    return await failed(e, undefined, "/portal/account");
  }
  refresh();
  return { status: "ok", message: "Your details are saved.", at: Date.now() };
}

export async function changePasswordAction(_: FormState, form: FormData): Promise<FormState> {
  const current = String(form.get("current_password") ?? "");
  const next = String(form.get("new_password") ?? "");
  const email = text(form, "email");
  const fields: Record<string, string> = {};
  if (!current) fields.current_password = "Enter your current password.";
  const pw = passwordProblem(next, email);
  if (pw) fields.new_password = pw;
  else if (next === current) fields.new_password = "Choose a password that differs from the current one.";
  if (Object.keys(fields).length) return invalid(fields);
  try {
    await clientApi("POST", "/me/password", { body: { current_password: current, new_password: next } });
  } catch (e) {
    if (e instanceof PortalError && e.code === "bad_credentials")
      return await failed(e, { current_password: "That isn't your current password." });
    if (e instanceof PortalError && e.code === "weak_password") return await failed(e, { new_password: e.message });
    return await failed(e, undefined, "/portal/account");
  }
  return {
    status: "ok",
    message: "Password changed. Other browsers signed in to this account are signed out.",
    at: Date.now(),
  };
}

/* ── Requests ────────────────────────────────────────────────────────────────────────────────────── */

export type SaveRequestResult = { ok: true; id: string } | { ok: false; code: string; message: string };

export async function saveRequestAction(input: {
  id?: string;
  setup: Setup;
  notes: string;
}): Promise<SaveRequestResult> {
  try {
    const body = { setup: input.setup, notes: input.notes.trim() || null };
    const out = input.id
      ? await clientApi<{ request: RequestDetail }>("POST", `/requests/${encodeURIComponent(input.id)}`, { body })
      : await clientApi<{ request: RequestDetail }>("POST", "/requests", { body });
    return { ok: true, id: out.request.id };
  } catch (e) {
    if (e instanceof PortalError && e.code === "signed_out") await clearSession();
    if (e instanceof PortalError && e.code === "invalid_input" && e.fields)
      return { ok: false, code: e.code, message: Object.values(e.fields).join(" ") };
    if (e instanceof PortalError) return { ok: false, code: e.code, message: e.message };
    return { ok: false, code: "unreachable", message: "Something interrupted the request. Try again in a moment." };
  }
}

export async function withdrawRequestAction(id: string, _: FormState, form: FormData): Promise<FormState> {
  try {
    await clientApi("POST", `/requests/${encodeURIComponent(id)}/withdraw`, {
      body: { reason: text(form, "reason") || undefined },
    });
  } catch (e) {
    return await failed(e, undefined, `/portal/requests/${id}`);
  }
  redirect(`/portal/requests/${encodeURIComponent(id)}?flash=withdrawn`);
}

/* ── Calls ───────────────────────────────────────────────────────────────────────────────────────── */

export type BookResult =
  | { ok: true; booking: Booking; email?: CallEmail }
  | { ok: false; code: string; message: string };

export async function bookCallAction(input: {
  starts_at: string;
  topic: string;
  request_id: string;
  client_timezone: string;
  reschedule?: string;
}): Promise<BookResult> {
  try {
    const out = input.reschedule
      ? await clientApi<{ booking: Booking; email?: CallEmail }>(
          "POST",
          `/bookings/${encodeURIComponent(input.reschedule)}/reschedule`,
          { body: { starts_at: input.starts_at } },
        )
      : await clientApi<{ booking: Booking; email?: CallEmail }>("POST", "/bookings", {
          body: {
            starts_at: input.starts_at,
            topic: input.topic.trim() || undefined,
            request_id: input.request_id || undefined,
            client_timezone: input.client_timezone,
          },
        });
    return { ok: true, booking: out.booking, email: out.email };
  } catch (e) {
    if (e instanceof PortalError && e.code === "signed_out") await clearSession();
    if (e instanceof PortalError) return { ok: false, code: e.code, message: e.message };
    return { ok: false, code: "unreachable", message: "Something interrupted the booking. Try again in a moment." };
  }
}

/** `from` is the portal page the client cancelled on; they land back there with a confirmation. */
export async function cancelCallAction(id: string, from: string, _: FormState, form: FormData): Promise<FormState> {
  let emailed = false;
  try {
    const out = await clientApi<{ email?: CallEmail }>("POST", `/bookings/${encodeURIComponent(id)}/cancel`, {
      body: { reason: text(form, "reason") || undefined },
    });
    emailed = out.email?.status === "sending";
  } catch (e) {
    return await failed(e, undefined, safeNext(from, "/portal/calls"));
  }
  redirect(`${safeNext(from, "/portal/calls")}?flash=${emailed ? "cancelled_emailed" : "cancelled"}`);
}

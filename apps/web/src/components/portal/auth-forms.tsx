"use client";

import { acceptInviteAction, passwordHelpAction, signInAction, signUpAction } from "@/app/portal/actions";
import { FormAlert, PasswordField, SubmitButton, TextField, useFocusFirstError } from "@/components/portal/form";
import { ArrowRight, CheckIcon, MailIcon } from "@/components/portal/icons";
import { EMAIL_RE, IDLE, passwordProblem, type FormState } from "@/lib/portal-types";
import Link from "next/link";
import { useActionState, useRef, useState, type FormEvent } from "react";

type Errors = Record<string, string | undefined>;

/** Field errors: the server's answer for a field wins until the person edits that field again. */
function useErrors(state: FormState) {
  const [local, setLocal] = useState<Errors>({});
  const [edited, setEdited] = useState<Record<string, number | undefined>>({});
  const server = state.status === "error" ? (state.fields ?? {}) : {};
  const error = (k: string) => local[k] ?? (edited[k] === state.at ? undefined : server[k]);
  return {
    error,
    set: (k: string, v?: string) => setLocal((e) => ({ ...e, [k]: v })),
    setAll: (e: Errors) => setLocal(e),
    edit: (k: string) => {
      setEdited((x) => ({ ...x, [k]: state.at }));
      setLocal((e) => ({ ...e, [k]: undefined }));
    },
  };
}

export function SignUpForm({ next }: { next?: string }) {
  const [state, action] = useActionState(signUpAction, IDLE);
  const form = useRef<HTMLFormElement>(null);
  useFocusFirstError(state, form);
  const [v, setV] = useState({ name: "", email: "", company: "", job_title: "", password: "" });
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const errs = useErrors(state);

  const check = (k: keyof typeof v, value = v[k]): string | undefined => {
    if (k === "name" && value.trim().length < 2) return "Enter your full name.";
    if (k === "email" && !EMAIL_RE.test(value.trim())) return "Enter a work email like name@company.com.";
    if (k === "company" && value.trim().length < 2) return "Enter your company name.";
    if (k === "password") return passwordProblem(value, v.email) ?? undefined;
    return undefined;
  };
  const change = (k: keyof typeof v) => (value: string) => {
    setV((s) => ({ ...s, [k]: value }));
    errs.edit(k);
    if (touched[k]) errs.set(k, check(k, value));
  };
  const blur = (k: keyof typeof v) => () => {
    if (!v[k] && k !== "password") return;
    setTouched((t) => ({ ...t, [k]: true }));
    errs.set(k, check(k));
  };
  const onSubmit = (e: FormEvent) => {
    const found: Errors = {};
    (["name", "email", "company", "password"] as const).forEach((k) => (found[k] = check(k)));
    setTouched({ name: true, email: true, company: true, password: true });
    errs.setAll(found);
    const first = Object.entries(found).find(([, m]) => m);
    if (first) {
      e.preventDefault();
      form.current?.querySelector<HTMLInputElement>(`[name=${first[0]}]`)?.focus();
    }
  };
  const emailTaken = state.code === "email_taken" && errs.error("email");
  const formLevel = state;

  return (
    <form ref={form} action={action} onSubmit={onSubmit} noValidate className="space-y-5">
      {next && <input type="hidden" name="next" value={next} />}
      <FormAlert state={formLevel} />
      <TextField
        label="Full name"
        name="name"
        autoComplete="name"
        value={v.name}
        onChange={change("name")}
        onBlur={blur("name")}
        error={errs.error("name")}
        required
      />
      <TextField
        label="Work email"
        name="email"
        type="email"
        autoComplete="email"
        inputMode="email"
        spellCheck={false}
        autoCapitalize="none"
        value={v.email}
        onChange={change("email")}
        onBlur={blur("email")}
        error={
          emailTaken ? (
            <>
              An account with this email exists.{" "}
              <Link
                href={`/portal/signin?email=${encodeURIComponent(v.email)}${next ? `&next=${encodeURIComponent(next)}` : ""}`}
                className="font-medium text-text underline underline-offset-4"
              >
                Sign in instead?
              </Link>
            </>
          ) : (
            errs.error("email")
          )
        }
        hint={emailTaken ? undefined : "You'll sign in with it, and call invites go here."}
        required
      />
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          label="Company"
          name="company"
          autoComplete="organization"
          value={v.company}
          onChange={change("company")}
          onBlur={blur("company")}
          error={errs.error("company")}
          required
        />
        <TextField
          label="Job title"
          optional
          name="job_title"
          autoComplete="organization-title"
          value={v.job_title}
          onChange={change("job_title")}
        />
      </div>
      <PasswordField
        value={v.password}
        onChange={change("password")}
        onBlur={blur("password")}
        error={errs.error("password")}
        email={v.email}
        meter
        hint="Different from your email. A short phrase you'll remember works well."
      />
      <div className="pt-2">
        <SubmitButton block pending="Creating your account…">
          Create account <ArrowRight size={17} />
        </SubmitButton>
      </div>
      <p className="text-center text-[14px] text-muted">
        Already have an account?{" "}
        <Link href={`/portal/signin${next ? `?next=${encodeURIComponent(next)}` : ""}`} className="link font-medium">
          Sign in
        </Link>
      </p>
    </form>
  );
}

export function SignInForm({ next, email: initialEmail = "" }: { next?: string; email?: string }) {
  const [state, action] = useActionState(signInAction, IDLE);
  const form = useRef<HTMLFormElement>(null);
  useFocusFirstError(state, form);
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const errs = useErrors(state);
  const onSubmit = (e: FormEvent) => {
    const found: Errors = {
      email: EMAIL_RE.test(email.trim()) ? undefined : "Enter the email you signed up with.",
      password: password ? undefined : "Enter your password.",
    };
    errs.setAll(found);
    const first = Object.entries(found).find(([, m]) => m);
    if (first) {
      e.preventDefault();
      form.current?.querySelector<HTMLInputElement>(`[name=${first[0]}]`)?.focus();
    }
  };
  const tone = state.code === "too_many_attempts" ? "warn" : "danger";
  return (
    <form ref={form} action={action} onSubmit={onSubmit} noValidate className="space-y-5">
      {next && <input type="hidden" name="next" value={next} />}
      <FormAlert state={state.status === "error" ? state : undefined} tone={tone}>
        {state.status === "error" && state.code === "too_many_attempts" ? (
          <>
            <strong className="font-semibold">Sign-in is paused for this email.</strong> {state.message} This keeps your
            account safe.
          </>
        ) : undefined}
      </FormAlert>
      <TextField
        label="Work email"
        name="email"
        type="email"
        autoComplete="email"
        inputMode="email"
        spellCheck={false}
        autoCapitalize="none"
        value={email}
        onChange={(x) => {
          setEmail(x);
          errs.edit("email");
        }}
        error={errs.error("email")}
        required
        autoFocus={!initialEmail}
      />
      <PasswordField
        value={password}
        onChange={(x) => {
          setPassword(x);
          errs.edit("password");
        }}
        error={errs.error("password")}
        autoComplete="current-password"
        aside={
          <Link
            href={`/portal/forgot${EMAIL_RE.test(email.trim()) ? `?email=${encodeURIComponent(email.trim())}` : ""}`}
            className="link text-[13px] font-normal"
          >
            Forgot password?
          </Link>
        }
      />
      <div className="pt-2">
        <SubmitButton block pending="Signing in…">
          Sign in <ArrowRight size={17} />
        </SubmitButton>
      </div>
      <p className="text-center text-[14px] text-muted">
        New to RamSpan?{" "}
        <Link href={`/portal/signup${next ? `?next=${encodeURIComponent(next)}` : ""}`} className="link font-medium">
          Create an account
        </Link>
      </p>
    </form>
  );
}

export function InviteForm({ token, email, reset = false }: { token: string; email: string; reset?: boolean }) {
  const [state, action] = useActionState(acceptInviteAction.bind(null, token), IDLE);
  const form = useRef<HTMLFormElement>(null);
  useFocusFirstError(state, form);
  const [password, setPassword] = useState("");
  const errs = useErrors(state);
  return (
    <form
      ref={form}
      action={action}
      noValidate
      onSubmit={(e) => {
        const p = passwordProblem(password, email);
        errs.set("password", p ?? undefined);
        if (p) {
          e.preventDefault();
          form.current?.querySelector<HTMLInputElement>("[name=password]")?.focus();
        }
      }}
      className="space-y-5"
    >
      <input type="hidden" name="email" value={email} />
      {reset && <input type="hidden" name="reset" value="1" />}
      {/* lets the browser save the password under the right account */}
      <input type="email" name="username" value={email} autoComplete="username" readOnly hidden />
      <FormAlert state={state} />
      <PasswordField
        label={reset ? "Choose a new password" : "Choose a password"}
        value={password}
        onChange={(x) => {
          setPassword(x);
          errs.edit("password");
          if (errs.error("password")) errs.set("password", passwordProblem(x, email) ?? undefined);
        }}
        error={errs.error("password")}
        email={email}
        meter
        hint="Different from your email. A short phrase you'll remember works well."
      />
      <div className="pt-2">
        <SubmitButton block pending={reset ? "Saving your password…" : "Setting up your account…"}>
          {reset ? "Save password and sign in" : "Set password and continue"} <ArrowRight size={17} />
        </SubmitButton>
      </div>
    </form>
  );
}

/** Forgotten password: with email on, a reset link arrives within a minute; otherwise the RamSpan team sends a new
 *  sign-in link. The answer reads the same for every address. */
export function ForgotForm({ email: initialEmail = "", emailOn = false }: { email?: string; emailOn?: boolean }) {
  const [state, action] = useActionState(passwordHelpAction, IDLE);
  const form = useRef<HTMLFormElement>(null);
  useFocusFirstError(state, form);
  const [email, setEmail] = useState(initialEmail);
  const errs = useErrors(state);
  if (state.status === "ok") {
    const sent = String(state.data?.email ?? email);
    const byEmail = state.data?.delivery === "email";
    const address = <span className="font-medium text-text [overflow-wrap:anywhere]">{sent}</span>;
    return (
      <div className="space-y-6" role="status" aria-live="polite">
        <div className="flex items-start gap-3.5 rounded-[var(--radius-card)] border border-line bg-surface p-5">
          <span
            className={
              byEmail
                ? "mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-quiet text-accent-ink"
                : "mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ok-quiet text-ok"
            }
          >
            {byEmail ? <MailIcon size={17} /> : <CheckIcon size={17} />}
          </span>
          <div className="min-w-0">
            {byEmail ? (
              <>
                <p className="text-[15.5px] font-semibold text-text">Check your inbox</p>
                <p className="mt-1.5 text-[14.5px] leading-relaxed text-muted">
                  If an account uses {address}, a link to choose a new password is on its way. It works once, for the
                  next 60 minutes.
                </p>
              </>
            ) : (
              <>
                <p className="text-[15.5px] font-semibold text-text">Your request is with the team</p>
                <p className="mt-1.5 text-[14.5px] leading-relaxed text-muted">
                  The RamSpan team will send a new sign-in link to {address}, usually within one working day. The link
                  lets you choose a new password.
                </p>
              </>
            )}
          </div>
        </div>
        {byEmail && (
          <p className="text-[13.5px] leading-relaxed text-muted">
            Nothing after a few minutes? Check your spam folder. If the email can&apos;t reach you, the RamSpan team
            sends you a link instead, usually within one working day.
          </p>
        )}
        <p className="text-[14px] leading-relaxed text-muted">
          Remembered it after all?{" "}
          <Link href={`/portal/signin?email=${encodeURIComponent(sent)}`} className="link font-medium">
            Sign in
          </Link>
        </p>
      </div>
    );
  }
  return (
    <form
      ref={form}
      action={action}
      noValidate
      onSubmit={(e) => {
        const problem = EMAIL_RE.test(email.trim()) ? undefined : "Enter the email you signed up with.";
        errs.set("email", problem);
        if (problem) {
          e.preventDefault();
          form.current?.querySelector<HTMLInputElement>("[name=email]")?.focus();
        }
      }}
      className="space-y-5"
    >
      <FormAlert
        state={state.status === "error" && state.code !== "invalid_input" ? state : undefined}
        tone={state.code === "too_many_attempts" ? "warn" : "danger"}
      />
      <TextField
        label="Work email"
        name="email"
        type="email"
        autoComplete="email"
        inputMode="email"
        spellCheck={false}
        autoCapitalize="none"
        value={email}
        onChange={(x) => {
          setEmail(x);
          errs.edit("email");
        }}
        error={errs.error("email")}
        hint="The email you sign in with."
        required
        autoFocus={!initialEmail}
      />
      <div className="pt-2">
        <SubmitButton block pending="Sending…">
          {emailOn ? "Email me a link" : "Ask for a new sign-in link"} <ArrowRight size={17} />
        </SubmitButton>
      </div>
      <p className="text-center text-[14px] text-muted">
        <Link href="/portal/signin" className="link font-medium">
          Back to sign in
        </Link>
      </p>
    </form>
  );
}

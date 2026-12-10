"use client";

import { acceptInviteAction, signInAction, signUpAction } from "@/app/portal/actions";
import {
  FormAlert,
  PasswordField,
  SubmitButton,
  TextField,
  useFocusFirstError,
} from "@/components/portal/form";
import { ArrowRight } from "@/components/portal/icons";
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
  const formLevel = state.status === "error" && !state.fields ? state : undefined;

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
            <strong className="font-semibold">Sign-in is paused for this email.</strong> {state.message} This keeps
            your account safe.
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

export function InviteForm({ token, email }: { token: string; email: string }) {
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
      {/* lets password managers save the pair under the right account */}
      <input type="email" name="username" value={email} autoComplete="username" readOnly hidden />
      <FormAlert state={state.status === "error" && !state.fields ? state : undefined} />
      <PasswordField
        label="Choose a password"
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
        <SubmitButton block pending="Setting up your account…">
          Set password and continue <ArrowRight size={17} />
        </SubmitButton>
      </div>
    </form>
  );
}

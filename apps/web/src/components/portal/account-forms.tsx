"use client";

import { changePasswordAction, saveProfileAction } from "@/app/portal/actions";
import { FormAlert, PasswordField, SubmitButton, TextField, useFocusFirstError } from "@/components/portal/form";
import { useToast } from "@/components/portal/toast";
import { IDLE, passwordProblem, type Account, type FormState } from "@/lib/portal-types";
import { useActionState, useEffect, useRef, useState, type FormEvent } from "react";

function useServerErrors(state: FormState) {
  const [cleared, setCleared] = useState<Record<string, number | undefined>>({});
  const fields = state.status === "error" ? (state.fields ?? {}) : {};
  return {
    get: (k: string) => (cleared[k] === state.at ? undefined : fields[k]),
    clear: (k: string) => setCleared((c) => ({ ...c, [k]: state.at })),
  };
}

export function ProfileForm({ account }: { account: Account }) {
  const [state, action] = useActionState(saveProfileAction, IDLE);
  const form = useRef<HTMLFormElement>(null);
  useFocusFirstError(state, form);
  const toast = useToast();
  const [v, setV] = useState({
    name: account.name,
    company: account.company,
    job_title: account.job_title ?? "",
    phone: account.phone ?? "",
  });
  const [local, setLocal] = useState<Record<string, string | undefined>>({});
  const server = useServerErrors(state);
  useEffect(() => {
    if (state.status === "ok" && state.message) toast(state.message);
  }, [state, toast]);
  const dirty =
    v.name !== account.name ||
    v.company !== account.company ||
    v.job_title !== (account.job_title ?? "") ||
    v.phone !== (account.phone ?? "");
  const change = (k: keyof typeof v) => (x: string) => {
    setV((s) => ({ ...s, [k]: x }));
    setLocal((e) => ({ ...e, [k]: undefined }));
    server.clear(k);
  };
  const onSubmit = (e: FormEvent) => {
    const found = {
      name: v.name.trim().length < 2 ? "Enter your full name." : undefined,
      company: v.company.trim().length < 2 ? "Enter your company name." : undefined,
    };
    setLocal(found);
    if (found.name || found.company) {
      e.preventDefault();
      form.current?.querySelector<HTMLInputElement>(`[name=${found.name ? "name" : "company"}]`)?.focus();
    }
  };
  return (
    <form ref={form} action={action} onSubmit={onSubmit} noValidate className="space-y-5">
      <FormAlert state={state.status === "error" && !state.fields ? state : undefined} />
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          label="Full name"
          name="name"
          autoComplete="name"
          value={v.name}
          onChange={change("name")}
          error={local.name ?? server.get("name")}
        />
        <TextField
          label="Work email"
          name="email_display"
          value={account.email}
          onChange={() => {}}
          readOnly
          disabled
          hint="Your sign-in email. Ask the team on a call to change it."
        />
        <TextField
          label="Company"
          name="company"
          autoComplete="organization"
          value={v.company}
          onChange={change("company")}
          error={local.company ?? server.get("company")}
        />
        <TextField
          label="Job title"
          optional
          name="job_title"
          autoComplete="organization-title"
          value={v.job_title}
          onChange={change("job_title")}
        />
        <TextField
          label="Phone"
          optional
          name="phone"
          type="tel"
          autoComplete="tel"
          value={v.phone}
          onChange={change("phone")}
          hint="Only used if the team needs to reach you about a call."
        />
      </div>
      <div className="flex flex-wrap items-center gap-3 pt-1">
        <SubmitButton size="md" pending="Saving…" disabled={!dirty}>
          Save changes
        </SubmitButton>
        {!dirty && state.status !== "ok" && <span className="text-[13px] text-faint">Edit a field to save.</span>}
      </div>
    </form>
  );
}

export function PasswordForm({ email }: { email: string }) {
  const [state, action] = useActionState(changePasswordAction, IDLE);
  const form = useRef<HTMLFormElement>(null);
  useFocusFirstError(state, form);
  const toast = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [local, setLocal] = useState<Record<string, string | undefined>>({});
  const server = useServerErrors(state);
  const [doneAt, setDoneAt] = useState<number | undefined>(undefined);
  if (state.status === "ok" && state.at !== doneAt) {
    // a fresh success: empty the fields for the next change
    setDoneAt(state.at);
    setCurrent("");
    setNext("");
  }
  useEffect(() => {
    if (state.status === "ok" && state.message) toast(state.message);
  }, [state, toast]);
  const onSubmit = (e: FormEvent) => {
    const found = {
      current_password: current ? undefined : "Enter your current password.",
      new_password:
        passwordProblem(next, email) ??
        (next && next === current ? "Choose a password that differs from the current one." : undefined),
    };
    setLocal(found);
    const first = Object.entries(found).find(([, m]) => m);
    if (first) {
      e.preventDefault();
      form.current?.querySelector<HTMLInputElement>(`[name=${first[0]}]`)?.focus();
    }
  };
  return (
    <form ref={form} action={action} onSubmit={onSubmit} noValidate className="space-y-5">
      <input type="hidden" name="email" value={email} />
      <input type="email" name="username" value={email} autoComplete="username" readOnly hidden />
      <FormAlert state={state.status === "error" && !state.fields ? state : undefined} />
      <div className="grid gap-5 sm:grid-cols-2">
        <PasswordField
          label="Current password"
          name="current_password"
          autoComplete="current-password"
          value={current}
          onChange={(x) => {
            setCurrent(x);
            setLocal((e) => ({ ...e, current_password: undefined }));
            server.clear("current_password");
          }}
          error={local.current_password ?? server.get("current_password")}
        />
        <PasswordField
          label="New password"
          name="new_password"
          value={next}
          onChange={(x) => {
            setNext(x);
            setLocal((e) => ({ ...e, new_password: undefined }));
            server.clear("new_password");
          }}
          error={local.new_password ?? server.get("new_password")}
          email={email}
          meter
        />
      </div>
      <p className="text-[13px] text-muted">
        Changing your password signs out every other browser where this account is signed in.
      </p>
      <SubmitButton size="md" variant="secondary" pending="Changing…">
        Change password
      </SubmitButton>
    </form>
  );
}

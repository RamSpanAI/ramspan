"use client";

import { btn } from "@/components/portal/button";
import { AlertIcon, CheckIcon, EyeIcon, EyeOffIcon } from "@/components/portal/icons";
import { PASSWORD_MIN, passwordStrength, type FormState } from "@/lib/portal-types";
import clsx from "clsx";
import { useEffect, useId, useState, type InputHTMLAttributes, type ReactNode, type RefObject } from "react";
import { useFormStatus } from "react-dom";

export const inputClass =
  "block h-11 w-full rounded-[var(--radius-sm)] border bg-surface px-3.5 text-[15px] text-text placeholder:text-faint transition-[border-color,box-shadow] duration-150 hover:border-text/35 focus:border-accent focus:outline-none focus-visible:shadow-[0_0_0_3px_var(--accent-quiet)] disabled:bg-surface-2 disabled:text-muted";

export function inputBorder(error?: unknown): string {
  return error ? "border-danger" : "border-line-strong";
}

/** Label, control, hint and error, wired for screen readers: the control gets aria-describedby and
 *  aria-invalid through the render prop. */
export function Field({
  label,
  optional,
  hint,
  error,
  children,
  className,
  aside,
}: {
  label: ReactNode;
  optional?: boolean;
  hint?: ReactNode;
  error?: ReactNode;
  children: (a11y: { id: string; "aria-describedby"?: string; "aria-invalid"?: boolean }) => ReactNode;
  className?: string;
  aside?: ReactNode;
}) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errId = error ? `${id}-err` : undefined;
  const describedBy = [errId, hintId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={clsx("min-w-0", className)}>
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-[14px] font-medium text-text">
          {label}
          {optional && <span className="ml-1.5 font-normal text-faint">(optional)</span>}
        </label>
        {aside}
      </div>
      {children({ id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })}
      {error && (
        <p id={errId} className="mt-1.5 flex items-start gap-1.5 text-[13px] leading-snug text-danger">
          <AlertIcon size={15} className="mt-px shrink-0" />
          <span>{error}</span>
        </p>
      )}
      {hint && (
        <p id={hintId} className="mt-1.5 text-[13px] leading-snug text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

export function TextField({
  label,
  name,
  optional,
  hint,
  error,
  value,
  onChange,
  onBlur,
  className,
  aside,
  ...rest
}: {
  label: ReactNode;
  name: string;
  optional?: boolean;
  hint?: ReactNode;
  error?: ReactNode;
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
  className?: string;
  aside?: ReactNode;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "onBlur" | "name" | "className">) {
  return (
    <Field label={label} optional={optional} hint={hint} error={error} className={className} aside={aside}>
      {(a11y) => (
        <input
          {...rest}
          {...a11y}
          name={name}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          className={clsx(inputClass, inputBorder(error))}
        />
      )}
    </Field>
  );
}

export function PasswordField({
  label = "Password",
  name = "password",
  value,
  onChange,
  onBlur,
  error,
  hint,
  meter,
  email,
  autoComplete = "new-password",
  aside,
}: {
  label?: ReactNode;
  name?: string;
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
  error?: ReactNode;
  hint?: ReactNode;
  meter?: boolean;
  email?: string;
  autoComplete?: string;
  aside?: ReactNode;
}) {
  const [shown, setShown] = useState(false);
  const strength = passwordStrength(value, email);
  const tones = ["bg-surface-3", "bg-danger", "bg-warn", "bg-ok", "bg-ok"];
  return (
    <Field label={label} error={error} hint={hint} aside={aside}>
      {(a11y) => (
        <>
          <div className="relative">
            <input
              {...a11y}
              type={shown ? "text" : "password"}
              name={name}
              value={value}
              autoComplete={autoComplete}
              spellCheck={false}
              autoCapitalize="none"
              onChange={(e) => onChange(e.target.value)}
              onBlur={onBlur}
              className={clsx(inputClass, inputBorder(error), "pr-12")}
            />
            <button
              type="button"
              onClick={() => setShown((s) => !s)}
              aria-pressed={shown}
              aria-label={shown ? "Hide password" : "Show password"}
              title={shown ? "Hide password" : "Show password"}
              className="absolute inset-y-1 right-1 inline-flex w-10 items-center justify-center rounded-[8px] text-muted transition-colors hover:bg-surface-2 hover:text-text"
            >
              {shown ? <EyeOffIcon size={18} /> : <EyeIcon size={18} />}
            </button>
          </div>
          {meter && (
            <div className="mt-2.5" aria-live="polite">
              <div className="grid grid-cols-4 gap-1.5" aria-hidden>
                {[1, 2, 3, 4].map((i) => (
                  <span
                    key={i}
                    className={clsx(
                      "h-1 rounded-full transition-colors duration-300",
                      strength.score >= i ? tones[strength.score] : "bg-surface-3",
                    )}
                  />
                ))}
              </div>
              <p className={clsx("mt-1.5 flex justify-between gap-3 text-[12.5px] text-muted", error && "sr-only")}>
                <span>
                  {value.length >= PASSWORD_MIN ? (
                    <span className="inline-flex items-center gap-1 text-ok">
                      <CheckIcon size={14} /> {PASSWORD_MIN}+ characters
                    </span>
                  ) : (
                    `At least ${PASSWORD_MIN} characters`
                  )}
                </span>
                {strength.label && (
                  <span className={clsx("font-medium", strength.score >= 3 ? "text-ok" : "text-muted")}>
                    <span className="sr-only">Password strength: </span>
                    {strength.label}
                  </span>
                )}
              </p>
            </div>
          )}
        </>
      )}
    </Field>
  );
}

export function TextArea({
  label,
  name,
  value,
  onChange,
  hint,
  optional,
  placeholder,
  rows = 4,
  maxLength,
  error,
}: {
  label: ReactNode;
  name: string;
  value: string;
  onChange: (v: string) => void;
  hint?: ReactNode;
  optional?: boolean;
  placeholder?: string;
  rows?: number;
  maxLength?: number;
  error?: ReactNode;
}) {
  return (
    <Field
      label={label}
      optional={optional}
      hint={hint}
      error={error}
      aside={
        maxLength ? (
          <span className="num font-mono text-[11.5px] text-faint">
            {value.length}/{maxLength}
          </span>
        ) : undefined
      }
    >
      {(a11y) => (
        <textarea
          {...a11y}
          name={name}
          value={value}
          rows={rows}
          maxLength={maxLength}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          className={clsx(inputClass, inputBorder(error), "h-auto resize-y py-2.5 leading-relaxed")}
        />
      )}
    </Field>
  );
}

/** A submit button that shows the form's pending state by itself. */
export function SubmitButton({
  children,
  pending: pendingLabel,
  variant = "primary",
  size = "lg",
  block,
  disabled,
}: {
  children: ReactNode;
  pending?: ReactNode;
  variant?: "primary" | "secondary" | "danger";
  size?: "sm" | "md" | "lg";
  block?: boolean;
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      className={btn({ variant, size, block })}
    >
      {pending && <Spinner />}
      {pending ? (pendingLabel ?? children) : children}
    </button>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={clsx("h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent", className)}
    />
  );
}

/** The form-level message: announced when it appears. */
export function FormAlert({
  state,
  children,
  tone = "danger",
}: {
  state?: FormState;
  children?: ReactNode;
  tone?: "danger" | "warn" | "ok" | "info";
}) {
  const body = children ?? (state?.status === "error" ? state.message : null);
  const map = {
    danger: "bg-danger-quiet before:bg-danger",
    warn: "bg-warn-quiet before:bg-warn",
    ok: "bg-ok-quiet before:bg-ok",
    info: "bg-info-quiet before:bg-info",
  }[tone];
  return (
    <div role="alert" aria-live="assertive" className={body ? "" : "sr-only"}>
      {body && (
        <div
          className={clsx(
            "relative flex items-start gap-2.5 overflow-hidden rounded-[var(--radius-sm)] py-3 pl-5 pr-4 text-[14px] leading-relaxed text-text before:absolute before:inset-y-0 before:left-0 before:w-[3px]",
            map,
          )}
        >
          <span className="min-w-0">{body}</span>
        </div>
      )}
    </div>
  );
}

/** After the server answers with field errors, move focus to the first one. */
export function useFocusFirstError(state: FormState, formRef: RefObject<HTMLFormElement | null>) {
  useEffect(() => {
    if (state.status !== "error" || !formRef.current) return;
    const first = formRef.current.querySelector<HTMLElement>("[aria-invalid='true']");
    (first ?? formRef.current.querySelector<HTMLElement>("[role='alert']"))?.focus?.();
  }, [state, formRef]);
}

"use client";

import { btn } from "@/components/portal/button";
import { FormAlert, SubmitButton, TextArea } from "@/components/portal/form";
import { CloseIcon } from "@/components/portal/icons";
import { useToast } from "@/components/portal/toast";
import { IDLE, type FormState } from "@/lib/portal-types";
import { useActionState, useEffect, useId, useRef, useState, type ReactNode } from "react";

/**
 * A confirm step for actions that change something for good (withdraw a request, cancel a call). Uses the
 * native dialog element: focus moves in, Escape closes it, and focus returns to the opening button.
 */
export function ConfirmDialog({
  trigger,
  title,
  body,
  confirm,
  pending,
  cancel = "Keep it",
  action,
  reasonLabel,
  reasonPlaceholder,
  triggerClass,
  disabled,
}: {
  trigger: ReactNode;
  title: string;
  body: ReactNode;
  confirm: string;
  pending: string;
  cancel?: string;
  action: (state: FormState, form: FormData) => Promise<FormState>;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  triggerClass?: string;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [reason, setReason] = useState("");
  const [state, formAction] = useActionState(action, IDLE);
  const toast = useToast();
  useEffect(() => {
    if (state.status === "ok") {
      ref.current?.close();
      if (state.message) toast(state.message);
    }
  }, [state, toast]);
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => ref.current?.showModal()}
        className={triggerClass ?? btn({ variant: "secondary", size: "sm" })}
      >
        {trigger}
      </button>
      <dialog
        ref={ref}
        aria-labelledby={titleId}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-[var(--radius-card)] border border-line bg-surface p-0 text-text"
        style={{ boxShadow: "var(--shadow-lift)" }}
        onClick={(e) => {
          if (e.target === ref.current) ref.current?.close();
        }}
      >
        <form action={formAction} className="p-6">
          <div className="flex items-start justify-between gap-4">
            <h2 id={titleId} className="font-display text-[24px] leading-tight text-text">
              {title}
            </h2>
            <button
              type="button"
              onClick={() => ref.current?.close()}
              aria-label="Close"
              className="-mr-2 -mt-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface-2 hover:text-text"
            >
              <CloseIcon size={17} />
            </button>
          </div>
          <div className="mt-3 text-[14.5px] leading-relaxed text-muted">{body}</div>
          {reasonLabel && (
            <div className="mt-5">
              <TextArea
                label={reasonLabel}
                optional
                name="reason"
                value={reason}
                onChange={setReason}
                rows={3}
                maxLength={500}
                placeholder={reasonPlaceholder}
              />
            </div>
          )}
          <div className="mt-4">
            <FormAlert state={state} />
          </div>
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" onClick={() => ref.current?.close()} className={btn({ variant: "secondary" })}>
              {cancel}
            </button>
            <SubmitButton variant="danger" size="md" pending={pending}>
              {confirm}
            </SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}

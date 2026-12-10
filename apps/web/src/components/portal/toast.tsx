"use client";

import { CheckIcon, CloseIcon } from "@/components/portal/icons";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

type Toast = { id: number; text: string };
const ToastContext = createContext<(text: string) => void>(() => {});

export function useToast() {
  return useContext(ToastContext);
}

/** Short confirmations after an action: announced politely, gone after a few seconds. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const show = useCallback(
    (text: string) => {
      const id = ++seq.current;
      setToasts((t) => [...t.slice(-2), { id, text }]);
      setTimeout(() => dismiss(id), 5000);
    },
    [dismiss],
  );
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4 sm:bottom-6 sm:items-end sm:px-6"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className="rise pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-[var(--radius-sm)] bg-band py-3 pl-4 pr-2 text-[14px] text-on-band"
            style={{ boxShadow: "var(--shadow-lift)" }}
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ok text-band">
              <CheckIcon size={14} />
            </span>
            <span className="min-w-0 flex-1 leading-snug">{t.text}</span>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              aria-label="Dismiss"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-on-band/60 transition-colors hover:bg-on-band/10 hover:text-on-band"
            >
              <CloseIcon size={15} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

const FLASH: Record<string, string> = {
  sent: "Request sent. We'll review it shortly.",
  saved: "Changes saved.",
  booked: "Your call is booked.",
  moved: "Your call has a new time.",
  withdrawn: "Request withdrawn. It's in your closed requests.",
  cancelled: "Call cancelled. Book another whenever it suits you.",
  cancelled_emailed: "Call cancelled. We're emailing you the update, so it leaves your calendar too.",
  signed_out: "You're signed out. See you soon.",
  password: "Your new password is set. Other browsers signed in to your account are signed out.",
};

/** Shows the toast a redirect asked for (?flash=sent) once, then tidies the address. */
export function FlashToast() {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const show = useToast();
  const key = params.get("flash") ?? (params.get("signed_out") ? "signed_out" : null);
  useEffect(() => {
    if (!key || !FLASH[key]) return;
    show(FLASH[key]);
    const rest = new URLSearchParams(params.toString());
    rest.delete("flash");
    rest.delete("signed_out");
    const q = rest.toString();
    router.replace(q ? `${path}?${q}` : path, { scroll: false });
  }, [key, params, path, router, show]);
  return null;
}

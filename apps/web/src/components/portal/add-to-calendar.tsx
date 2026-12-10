"use client";

import { btn } from "@/components/portal/button";
import { CalendarIcon, ChevronDown, DownloadIcon, ExternalIcon, InfoIcon } from "@/components/portal/icons";
import {
  clientCallEvent,
  clientIcsPath,
  googleCalendarUrl,
  outlookCalendarUrl,
  type CallForCalendar,
} from "@/lib/calendar";
import clsx from "clsx";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

/* ── Which calls this browser added, and at what time ────────────────────────────────────────────── */

const KEY = "rs-portal-calendar-v1";
const listeners = new Set<() => void>();

function readAdded(): Record<string, string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}

/** Remembers the start time a call had when the client added it to a calendar. */
function markAdded(id: string, startsAt: string) {
  try {
    const added = readAdded();
    delete added[id];
    added[id] = startsAt;
    // the most recent few are enough
    const keep = Object.entries(added).slice(-20);
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(keep)));
  } catch {
    /* private mode: the hint simply stays away */
  }
  listeners.forEach((l) => l());
}

/** True when this browser added the call to a calendar at a time that has since changed. */
export function useCalendarOutdated(call: { id: string; starts_at: string }): boolean {
  const added = useSyncExternalStore(
    subscribe,
    () => readAdded()[call.id] ?? null,
    () => null,
  );
  return added !== null && Date.parse(added) !== Date.parse(call.starts_at);
}

/** A short note on a call whose time changed after the client added it to their calendar. */
export function CalendarUpdateHint({
  call,
  className,
}: {
  call: { id: string; starts_at: string };
  className?: string;
}) {
  const outdated = useCalendarOutdated(call);
  if (!outdated) return null;
  return (
    <CalendarNote className={className}>
      New time. Add the call to your calendar again so it shows the update.
    </CalendarNote>
  );
}

export function CalendarNote({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p
      className={clsx(
        "flex items-start gap-2 rounded-[8px] bg-accent-quiet/60 px-3 py-2 text-[12.5px] leading-snug text-text",
        className,
      )}
    >
      <InfoIcon size={15} className="mt-px shrink-0 text-accent-ink" />
      <span>{children}</span>
    </p>
  );
}

/* ── The control ─────────────────────────────────────────────────────────────────────────────────── */

type Placement = { top: number; left: number; width: number; up: boolean };

/**
 * "Add to calendar": a button that opens a short menu. Google Calendar comes first and opens with the call
 * filled in; Outlook.com does the same; the .ics file suits Apple Calendar and the Outlook app. The menu sits
 * in a layer above the page, so cards that clip their content never cut it off.
 */
export function AddToCalendar({
  call,
  requestTitle,
  size = "sm",
  variant = "secondary",
  align = "start",
  className,
}: {
  call: CallForCalendar;
  requestTitle?: string | null;
  size?: "sm" | "md" | "lg";
  variant?: "secondary" | "quiet" | "primary";
  align?: "start" | "center" | "end";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<Placement | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const event = useMemo(() => clientCallEvent(call, requestTitle), [call, requestTitle]);
  const upwards = useRef(false);

  /** Places the menu under the button. `opening`: when it does not fit below, the page scrolls up to make space,
   *  so the menu never covers what the client is looking at; only at the very end of a page does it open upwards. */
  const position = useCallback(
    (opening = false) => {
      const b = button.current;
      if (!b) return;
      let r = b.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      const width = Math.min(316, vw - 24);
      const wanted = align === "end" ? r.right - width : align === "center" ? r.left + r.width / 2 - width / 2 : r.left;
      const left = Math.max(12, Math.min(wanted, vw - width - 12));
      const height = menu.current?.offsetHeight ?? 260;
      if (opening) {
        const short = r.bottom + 8 + height + 12 - vh;
        const space = document.documentElement.scrollHeight - window.scrollY - vh;
        upwards.current = false;
        if (short > 0 && space >= short) {
          window.scrollBy({ top: short, behavior: "instant" });
          r = b.getBoundingClientRect();
        } else if (short > 0) upwards.current = r.top - 8 - height > 12;
      }
      const up = upwards.current;
      setPlace({ top: up ? r.top - 8 - height : r.bottom + 8, left, width, up });
    },
    [align],
  );

  useLayoutEffect(() => {
    if (!open) return;
    position(true);
    const raf = requestAnimationFrame(() =>
      menu.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(raf);
  }, [open, position]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !button.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    const follow = () => position();
    window.addEventListener("resize", follow);
    window.addEventListener("scroll", follow, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("resize", follow);
      window.removeEventListener("scroll", follow, true);
    };
  }, [open, position]);

  const close = (refocus: boolean) => {
    setOpen(false);
    setPlace(null);
    if (refocus) button.current?.focus();
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []);
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      items[(i + step + items.length) % items.length]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      items[items.length - 1]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      close(true);
    } else if (e.key === "Tab") {
      close(false);
    }
  };

  const chosen = () => {
    markAdded(call.id, call.starts_at);
    close(false);
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        data-add-calendar
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => (open ? close(false) : setOpen(true))}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className={btn({ variant, size, className })}
      >
        <CalendarIcon size={size === "lg" ? 17 : 15} />
        Add to calendar
        <ChevronDown
          size={size === "lg" ? 16 : 14}
          className={clsx("-mr-1 opacity-70 transition-transform duration-150", open && "rotate-180")}
        />
      </button>
      {open &&
        createPortal(
          <div
            ref={menu}
            id={menuId}
            role="menu"
            aria-label="Add this call to a calendar"
            onKeyDown={onKey}
            className="fixed z-50 overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface p-1.5 text-left"
            style={{
              top: place?.top ?? -9999,
              left: place?.left ?? -9999,
              width: place?.width ?? 316,
              boxShadow: "var(--shadow-lift)",
              visibility: place ? "visible" : "hidden",
            }}
          >
            <MenuLink
              href={googleCalendarUrl(event)}
              external
              onChoose={chosen}
              icon={<CalendarIcon size={17} />}
              label="Google Calendar"
              hint="Opens with the call filled in. Press Save."
              featured
            />
            <MenuLink
              href={outlookCalendarUrl(event)}
              external
              onChoose={chosen}
              icon={<CalendarIcon size={17} />}
              label="Outlook.com"
              hint="Outlook on the web, filled in."
            />
            <div role="separator" className="mx-2 my-1.5 h-px bg-line" />
            <MenuLink
              href={clientIcsPath(call.id)}
              onChoose={chosen}
              icon={<DownloadIcon size={17} />}
              label="Download .ics file"
              hint="For Apple Calendar or the Outlook app. Opening the file adds the call."
            />
          </div>,
          document.body,
        )}
    </>
  );
}

function MenuLink({
  href,
  external,
  onChoose,
  icon,
  label,
  hint,
  featured,
}: {
  href: string;
  external?: boolean;
  onChoose: () => void;
  icon: ReactNode;
  label: string;
  hint: string;
  featured?: boolean;
}) {
  return (
    <a
      role="menuitem"
      tabIndex={-1}
      href={href}
      target={external ? "_blank" : undefined}
      rel={external ? "noopener noreferrer" : undefined}
      onClick={onChoose}
      className="group flex items-start gap-3 rounded-[10px] px-2.5 py-2.5 text-text outline-none transition-colors hover:bg-surface-2 focus-visible:bg-surface-2"
    >
      <span
        className={clsx(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px]",
          featured ? "bg-accent text-on-accent" : "bg-surface-2 text-muted group-hover:text-text",
        )}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-[14px] font-medium leading-tight">
          {label}
          {external && <ExternalIcon size={13} className="text-faint" />}
        </span>
        <span className="mt-0.5 block text-[12.5px] leading-snug text-muted">{hint}</span>
      </span>
    </a>
  );
}

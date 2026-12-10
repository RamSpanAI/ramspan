"use client";

import { signOutAction } from "@/app/portal/actions";
import { CalendarIcon, ListIcon, SignOutIcon, UserIcon } from "@/components/portal/icons";
import { initials } from "@/lib/portal-types";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

export type NavAccount = { name: string; email: string; company: string };

export const ACCOUNT_LINKS = [
  { href: "/portal", label: "My requests", icon: ListIcon },
  { href: "/portal/calls", label: "Calls", icon: CalendarIcon },
  { href: "/portal/account", label: "Account", icon: UserIcon },
] as const;

export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-ink font-semibold text-on-ink"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}
    >
      {initials(name)}
    </span>
  );
}

/** The signed-in client's menu in the site header: a disclosure button with a short list of links. */
export function AccountMenu({ account }: { account: NavAccount }) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [lastPath, setLastPath] = useState(path);
  if (path !== lastPath) {
    // a link was followed: close the menu
    setLastPath(path);
    setOpen(false);
  }
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={root} className="relative ml-1">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-9 items-center gap-2 rounded-full p-0.5 transition-colors hover:bg-surface-2"
      >
        <Avatar name={account.name} size={32} />
        <span className="sr-only">Account menu for {account.name}</span>
      </button>
      {open && (
        <div
          id={menuId}
          className="rise absolute right-0 top-[calc(100%+10px)] z-40 w-[268px] overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface"
          style={{ boxShadow: "var(--shadow-lift)", animationDuration: "220ms" }}
        >
          <div className="flex items-center gap-3 border-b border-line px-4 py-4">
            <Avatar name={account.name} size={38} />
            <div className="min-w-0">
              <p className="truncate text-[14px] font-semibold text-text">{account.name}</p>
              <p className="truncate text-[12.5px] text-muted">{account.company}</p>
            </div>
          </div>
          <ul className="p-1.5">
            {ACCOUNT_LINKS.map(({ href, label, icon: Icon }) => (
              <li key={href}>
                <Link
                  href={href}
                  onClick={() => setOpen(false)}
                  aria-current={path === href ? "page" : undefined}
                  className="flex items-center gap-3 rounded-[8px] px-3 py-2.5 text-[14px] text-text transition-colors hover:bg-surface-2 aria-[current=page]:bg-surface-2"
                >
                  <Icon size={17} className="text-muted" />
                  {label}
                </Link>
              </li>
            ))}
          </ul>
          <form action={signOutAction} className="border-t border-line p-1.5">
            <button
              type="submit"
              className="flex w-full items-center gap-3 rounded-[8px] px-3 py-2.5 text-left text-[14px] text-text transition-colors hover:bg-surface-2"
            >
              <SignOutIcon size={17} className="text-muted" />
              Sign out
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

"use client";

import { ThemeToggle } from "@/components/client";
import { ACCOUNT_LINKS, AccountMenu, Avatar, type NavAccount } from "@/components/portal/account-menu";
import { signOutAction } from "@/app/portal/actions";
import { REPO_URL, WHITEPAPER_PDF } from "@/lib/site";
import clsx from "clsx";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

// Miners submit with the ramspan-miner command line and validators set weights with ramspan-validator;
// the one signed-in area is the client portal under /portal.
const NAV = [
  { href: "/", label: "Overview" },
  { href: "/dashboard", label: "Dashboard" },
  { href: "/docs", label: "Docs" },
  { href: "/status", label: "Status" },
  { href: "/portal", label: "Clients" },
] as const;

export function Wordmark({ className, size = 21 }: { className?: string; size?: number }) {
  return (
    <span className={clsx("inline-flex items-center gap-2.5", className)}>
      <Logomark size={Math.round(size * 1.3)} />
      <span
        className="font-display leading-none text-text"
        style={{ fontSize: size, fontWeight: 540, letterSpacing: "-0.02em" }}
      >
        Ram
        <span className="display-accent" style={{ marginLeft: "-0.03em" }}>
          Span
        </span>
      </span>
    </span>
  );
}

/**
 * The RamSpan mark: a ram's horn curling around one memory cell. A dark tile with a cream horn on the light
 * theme and the reverse on the dark theme; the cell keeps the accent colour. Legible down to 16 px.
 */
export function Logomark({ size = 28, title = "RamSpan" }: { size?: number; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={title} className="shrink-0">
      <rect width="64" height="64" rx="15" fill="var(--ink)" />
      <path d={HORN} fill="var(--bg)" />
      <rect x="32.39" y="26.31" width="8.56" height="8.56" rx="2.23" fill="var(--accent)" />
    </svg>
  );
}

const HORN =
  "M29.74 33.11C29.82 34.59 30.27 36.24 31.32 37.69C32.37 39.13 33.97 40.37 35.94 41.05C37.91 41.73 40.24 41.84 42.54 41.19C44.84 40.54 47.1 39.14 48.83 37.06C50.57 34.99 51.77 32.25 52.07 29.25C52.37 26.24 51.77 22.97 50.19 20.03C48.61 17.08 46.05 14.47 42.81 12.74C39.57 11.02 35.66 10.2 31.68 10.6C27.71 11 23.68 12.61 20.33 15.35C16.97 18.09 14.32 21.95 12.94 26.41C11.56 30.86 11.47 35.9 12.86 40.7C14.26 45.5 17.15 50.04 21.22 53.5L28.18 43.18C25.9 41.35 24.22 38.89 23.37 36.24C22.51 33.59 22.47 30.76 23.17 28.21C23.87 25.67 25.32 23.41 27.2 21.76C29.08 20.11 31.39 19.08 33.72 18.77C36.05 18.45 38.4 18.84 40.38 19.81C42.37 20.77 43.99 22.29 45.04 24.06C46.08 25.83 46.55 27.84 46.44 29.74C46.34 31.64 45.66 33.42 44.61 34.81C43.55 36.21 42.12 37.21 40.62 37.72C39.11 38.23 37.53 38.24 36.16 37.85C34.79 37.46 33.63 36.66 32.84 35.68C32.05 34.69 31.59 33.54 31.62 32.43Z";

export function TopNav({ account }: { account?: NavAccount | null }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const isActive = (href: string) => path === href || (href !== "/" && path.startsWith(href));
  const icon =
    "inline-flex h-9 w-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-text";
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-bg/85 backdrop-blur-md supports-[backdrop-filter]:bg-bg/70">
      <div className="mx-auto flex h-16 max-w-[1200px] items-center gap-6 px-5 sm:px-8">
        <Link href="/" className="shrink-0 rounded-[var(--radius-sm)]" aria-label="RamSpan home">
          <Wordmark />
        </Link>
        <div className="ml-auto flex items-center">
          <nav aria-label="Main" className="hidden lg:block">
            <ul className="flex items-center gap-0.5">
              {NAV.map((item) => {
                const active = isActive(item.href);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={clsx(
                        "relative whitespace-nowrap rounded-full px-3 py-1.5 text-[14px] transition-colors",
                        active ? "text-text" : "text-muted hover:text-text",
                      )}
                    >
                      {item.label}
                      {active && (
                        <span aria-hidden className="absolute inset-x-3 -bottom-[17px] h-[2px] rounded-full bg-accent" />
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
          <span aria-hidden className="mx-3 hidden h-5 w-px bg-line-strong lg:block" />
          <div className="flex items-center gap-0.5">
            <a href={WHITEPAPER_PDF} target="_blank" rel="noreferrer" aria-label="Whitepaper (PDF)" title="Whitepaper" className={icon}>
              <WhitepaperIcon />
            </a>
            <a href={REPO_URL} target="_blank" rel="noreferrer" aria-label="RamSpan on GitHub" title="RamSpan on GitHub" className={icon}>
              <GitHubIcon />
            </a>
            <ThemeToggle />
            {account && <AccountMenu account={account} />}
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-text hover:bg-surface-2 lg:hidden"
            >
              <span className="sr-only">Menu</span>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
                {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 8h16M4 16h16" />}
              </svg>
            </button>
          </div>
        </div>
      </div>
      {open && (
        <nav aria-label="Main (compact)" className="border-t border-line bg-bg px-5 pb-5 pt-3 lg:hidden">
          <ul className="grid gap-0.5">
            {NAV.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={() => setOpen(false)}
                  aria-current={isActive(item.href) ? "page" : undefined}
                  className={clsx(
                    "flex items-center justify-between rounded-[var(--radius-sm)] px-3 py-3 text-[16px]",
                    isActive(item.href) ? "bg-surface-2 text-text" : "text-muted hover:bg-surface-2 hover:text-text",
                  )}
                >
                  {item.label}
                  <span aria-hidden className="text-faint">→</span>
                </Link>
              </li>
            ))}
          </ul>
          {account && (
            <div className="mt-3 border-t border-line pt-3">
              <div className="flex items-center gap-3 px-3 pb-2">
                <Avatar name={account.name} size={34} />
                <div className="min-w-0">
                  <p className="truncate text-[14px] font-semibold text-text">{account.name}</p>
                  <p className="truncate text-[12.5px] text-muted">{account.company}</p>
                </div>
              </div>
              <ul className="grid gap-0.5">
                {ACCOUNT_LINKS.map(({ href, label }) => (
                  <li key={href}>
                    <Link
                      href={href}
                      onClick={() => setOpen(false)}
                      aria-current={path === href ? "page" : undefined}
                      className="flex items-center justify-between rounded-[var(--radius-sm)] px-3 py-3 text-[16px] text-muted hover:bg-surface-2 hover:text-text aria-[current=page]:bg-surface-2 aria-[current=page]:text-text"
                    >
                      {label}
                      <span aria-hidden className="text-faint">→</span>
                    </Link>
                  </li>
                ))}
                <li>
                  <form action={signOutAction}>
                    <button
                      type="submit"
                      className="flex w-full items-center justify-between rounded-[var(--radius-sm)] px-3 py-3 text-left text-[16px] text-muted hover:bg-surface-2 hover:text-text"
                    >
                      Sign out
                    </button>
                  </form>
                </li>
              </ul>
            </div>
          )}
        </nav>
      )}
    </header>
  );
}

function WhitepaperIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5M9 13h6M9 17h6M9 9h2" />
    </svg>
  );
}

function GitHubIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.56-.29-5.25-1.28-5.25-5.7 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.43-2.7 5.4-5.27 5.69.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
    </svg>
  );
}

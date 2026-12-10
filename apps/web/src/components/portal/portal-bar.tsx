"use client";

import { btn } from "@/components/portal/button";
import { PlusIcon } from "@/components/portal/icons";
import clsx from "clsx";
import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/portal", label: "Overview", match: (p: string) => p === "/portal" || p.startsWith("/portal/requests") },
  { href: "/portal/estimate", label: "Savings", match: (p: string) => p.startsWith("/portal/estimate") },
  { href: "/portal/calls", label: "Calls", match: (p: string) => p.startsWith("/portal/calls") },
  { href: "/portal/account", label: "Account", match: (p: string) => p.startsWith("/portal/account") },
];

/** The client area's own bar under the site header: where you are, and the one thing you most often do. */
export function PortalBar({ company }: { company: string }) {
  const path = usePathname();
  const onNew = path.startsWith("/portal/requests/new");
  // the dashboard header carries its own "New request"
  const showNew = !onNew && path !== "/portal";
  return (
    <div className="border-b border-line bg-surface/60">
      <div className="mx-auto flex h-[52px] max-w-[1200px] items-center gap-4 px-5 sm:px-8">
        <p className="hidden shrink-0 items-center gap-2 md:flex">
          <span aria-hidden className="h-2 w-2 rounded-[3px] bg-accent" />
          <span className="eyebrow text-text">Client portal</span>
          <span aria-hidden className="text-faint">
            ·
          </span>
          <span className="max-w-[200px] truncate text-[13px] text-muted">{company}</span>
        </p>
        <span aria-hidden className="hidden h-5 w-px bg-line-strong md:block" />
        <nav aria-label="Client portal" className="-mx-2 min-w-0 flex-1 overflow-x-auto">
          <ul className="flex items-center gap-0.5 px-2">
            {TABS.map((t) => {
              const active = t.match(path) && !onNew;
              return (
                <li key={t.href}>
                  <Link
                    href={t.href}
                    aria-current={active ? "page" : undefined}
                    className={clsx(
                      "relative inline-flex h-[52px] items-center whitespace-nowrap px-3 text-[14px] transition-colors",
                      active ? "font-medium text-text" : "text-muted hover:text-text",
                    )}
                  >
                    {t.label}
                    {active && (
                      <span aria-hidden className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-accent" />
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        {showNew && (
          <Link
            href="/portal/requests/new"
            className={btn({ variant: "secondary", size: "sm", className: "shrink-0" })}
          >
            <PlusIcon size={15} />
            <span className="sr-only sm:not-sr-only">New request</span>
          </Link>
        )}
      </div>
    </div>
  );
}

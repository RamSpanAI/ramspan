import { btn } from "@/components/portal/button";
import { ArrowLeft } from "@/components/portal/icons";
import clsx from "clsx";
import Link from "next/link";
import type { ReactNode } from "react";

export const CONTAINER = "mx-auto w-full max-w-[1200px] px-5 sm:px-8";

export function PortalPage({
  children,
  narrow,
  className,
}: {
  children: ReactNode;
  narrow?: boolean;
  className?: string;
}) {
  return (
    <div className={clsx(CONTAINER, "pb-24 pt-8 sm:pt-12", className)}>
      <div className={clsx(narrow && "mx-auto max-w-[820px]")}>{children}</div>
    </div>
  );
}

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="group mb-5 inline-flex items-center gap-1.5 rounded-[8px] text-[13.5px] text-muted transition-colors hover:text-text"
    >
      <ArrowLeft size={15} className="transition-transform group-hover:-translate-x-0.5" />
      {children}
    </Link>
  );
}

/** The top of a portal page: calmer than the public pages' headers. */
export function PortalHeader({
  eyebrow,
  title,
  lede,
  actions,
  children,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  lede?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="rise">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
        <div className="min-w-0 max-w-3xl">
          {eyebrow && <div className="eyebrow">{eyebrow}</div>}
          <h1 className="font-display text-balance mt-2.5 text-[32px] leading-[1.1] text-text sm:text-[42px]">
            {title}
          </h1>
          {lede && <div className="mt-3 max-w-2xl text-[15.5px] leading-relaxed text-muted">{lede}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </header>
  );
}

export function SectionTitle({
  title,
  count,
  action,
  id,
}: {
  title: ReactNode;
  count?: number;
  action?: ReactNode;
  id?: string;
}) {
  return (
    <div className="mb-4 flex items-end justify-between gap-4">
      <h2 id={id} className="text-[17px] font-semibold tracking-[-0.01em] text-text">
        {title}
        {count !== undefined && (
          <span className="num ml-2 rounded-full bg-surface-2 px-2 py-0.5 align-middle font-mono text-[12px] font-medium text-muted">
            {count}
          </span>
        )}
      </h2>
      {action}
    </div>
  );
}

/** A plain surface panel with the site's card look. */
export function Panel({
  children,
  className,
  as: As = "section",
  ...rest
}: {
  children: ReactNode;
  className?: string;
  as?: "section" | "div" | "article" | "aside";
  "aria-labelledby"?: string;
  id?: string;
}) {
  return (
    <As
      {...rest}
      className={clsx("min-w-0 rounded-[var(--radius-card)] border border-line bg-surface", className)}
      style={{ boxShadow: "var(--shadow)" }}
    >
      {children}
    </As>
  );
}

/** When the client service is busy: a calm page with a way forward. */
export function ServiceState({ title, body, retry }: { title?: string; body?: ReactNode; retry: string }) {
  return (
    <PortalPage narrow>
      <div className="rounded-[var(--radius-card)] border border-dashed border-line-strong bg-surface/60 px-6 py-16 text-center">
        <p className="eyebrow">Client portal</p>
        <h1 className="font-display mx-auto mt-4 max-w-lg text-[30px] leading-tight text-text">
          {title ?? "This page is taking a moment to load"}
        </h1>
        <p className="mx-auto mt-3 max-w-md text-[15px] leading-relaxed text-muted">
          {body ?? "The client service is busy for a moment. Your requests and calls are safe; try again shortly."}
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-2">
          <Link href={retry} className={btn({ variant: "primary" })}>
            Try again
          </Link>
          <Link href="/" className={btn({ variant: "secondary" })}>
            Back to ramspan.com
          </Link>
        </div>
      </div>
    </PortalPage>
  );
}

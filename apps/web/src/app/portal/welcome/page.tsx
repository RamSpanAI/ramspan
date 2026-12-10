import { ArrowRight, CalendarIcon, LayersIcon } from "@/components/portal/icons";
import { PortalPage } from "@/components/portal/page";
import { firstName } from "@/lib/portal-types";
import { requireAccount } from "@/lib/portal-api";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Welcome" };

export default async function WelcomePage() {
  const account = await requireAccount("/portal/welcome");
  return (
    <PortalPage narrow className="sm:pt-16">
      <div className="rise text-center">
        <p className="eyebrow">{account.company}</p>
        <h1 className="font-display text-balance mx-auto mt-4 max-w-2xl text-[38px] leading-[1.06] text-text sm:text-[52px]">
          Welcome to RamSpan, <span className="display-accent">{firstName(account.name)}.</span>
        </h1>
        <p className="mx-auto mt-4 max-w-lg text-[16.5px] leading-relaxed text-muted">
          Your account is ready. How would you like to start?
        </p>
      </div>
      <div className="rise rise-2 mt-12 grid gap-5 md:grid-cols-2">
        <Choice
          href="/portal/requests/new"
          icon={<LayersIcon size={24} />}
          title="Describe your setup"
          body="Four short steps: GPUs, model and engine, traffic, goals. If it matches a live profile, you'll see its results right after you send it."
          cta="Start"
          primary
        />
        <Choice
          href="/portal/calls/book"
          icon={<CalendarIcon size={24} />}
          title="Book a call first"
          body="Pick a time that suits you and talk it through with the team. You can describe your setup together."
          cta="Pick a time"
        />
      </div>
      <p className="rise rise-3 mt-10 text-center text-[14px] text-muted">
        Just looking around?{" "}
        <Link href="/portal" className="link">
          Go to your dashboard
        </Link>
      </p>
    </PortalPage>
  );
}

function Choice({
  href,
  icon,
  title,
  body,
  cta,
  primary,
}: {
  href: string;
  icon: ReactNode;
  title: string;
  body: string;
  cta: string;
  primary?: boolean;
}) {
  return (
    <Link
      href={href}
      className={
        "group relative flex flex-col overflow-hidden rounded-[20px] border p-7 transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)] sm:p-8 " +
        (primary ? "border-accent/40 bg-surface" : "border-line bg-surface")
      }
      style={{ boxShadow: "var(--shadow)" }}
    >
      {primary && (
        <div aria-hidden className="glow pointer-events-none absolute -right-24 -top-24 h-[300px] w-[300px]" />
      )}
      <span
        className={
          "relative flex h-12 w-12 items-center justify-center rounded-[14px] " +
          (primary ? "bg-accent text-on-accent" : "border border-line bg-bg text-text")
        }
      >
        {icon}
      </span>
      <p className="relative mt-8 font-display text-[28px] leading-tight text-text">{title}</p>
      <p className="relative mt-2.5 flex-1 text-[15px] leading-relaxed text-muted">{body}</p>
      <span
        className={
          "relative mt-8 inline-flex items-center gap-2 text-[15px] font-medium " +
          (primary ? "text-accent-ink" : "text-text")
        }
      >
        {cta}
        <ArrowRight size={17} className="transition-transform group-hover:translate-x-1" />
      </span>
    </Link>
  );
}

import { SignUpForm } from "@/components/portal/auth-forms";
import { AuthHeading, AuthLayout, NextSteps } from "@/components/portal/auth-layout";
import { currentAccount, getOptions } from "@/lib/portal-api";
import { pct } from "@/lib/portal-types";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = { title: "Create an account" };

export default async function SignUpPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const safe = next?.startsWith("/portal") ? next : undefined;
  if (await currentAccount()) redirect(safe ?? "/portal");
  const profile = (await getOptions())?.open_profiles[0] ?? null;
  return (
    <AuthLayout
      aside={
        <>
          <p className="font-display text-balance text-[30px] leading-[1.12] text-text sm:text-[34px]">
            One place for your requests, <span className="display-accent">results and calls.</span>
          </p>
          <div className="mt-10">
            <NextSteps
              title="What happens next"
              steps={[
                ["Describe your setup", "GPUs, model and engine, traffic and goals, in four short steps."],
                ["Follow the results", "If it matches a live profile, its measured results appear right away."],
                ["Deploy the faster engine", "A Dockerfile, engine arguments and a run command, ready to copy."],
              ]}
            />
          </div>
          {profile && (
            <div className="mt-10 flex items-center gap-4 rounded-[var(--radius-card)] border border-line bg-bg/80 p-5 backdrop-blur">
              <span className="font-display shrink-0 text-[34px] leading-none text-accent-ink">
                {pct(profile.gain_pct)}
              </span>
              <p className="text-[13.5px] leading-snug text-muted">
                <span className="inline-flex items-center gap-1.5 font-medium text-text">
                  <span aria-hidden className="live-dot text-ok" /> Live now
                </span>
                <br />
                more requests per GPU on {profile.title}
              </p>
            </div>
          )}
        </>
      }
    >
      <AuthHeading
        eyebrow="Client portal"
        title="Create your account"
        lede="Tell us who you are. Your setup comes next."
      />
      <div className="mt-8">
        <SignUpForm next={safe} />
      </div>
    </AuthLayout>
  );
}

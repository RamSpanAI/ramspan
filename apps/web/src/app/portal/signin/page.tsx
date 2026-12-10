import { SignInForm } from "@/components/portal/auth-forms";
import { AuthHeading, AuthLayout } from "@/components/portal/auth-layout";
import { FormAlert } from "@/components/portal/form";
import { ProofCard } from "@/components/portal/live-profile";
import { currentAccount, getOptions } from "@/lib/portal-api";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; email?: string; ended?: string }>;
}) {
  const { next, email, ended } = await searchParams;
  const safe = next?.startsWith("/portal") ? next : undefined;
  if (await currentAccount()) redirect(safe ?? "/portal");
  const profile = (await getOptions())?.open_profiles[0] ?? null;
  return (
    <AuthLayout
      aside={
        profile ? (
          <>
            <p className="font-display text-balance mb-8 text-[30px] leading-[1.12] text-text sm:text-[34px]">
              Results keep moving <span className="display-accent">while you&apos;re away.</span>
            </p>
            <ProofCard profile={profile} />
          </>
        ) : undefined
      }
    >
      <AuthHeading
        eyebrow="Client portal"
        title="Welcome back"
        lede="Sign in to follow your requests, results and calls."
      />
      {ended && (
        <div className="mt-6">
          <FormAlert tone="info">Your session has ended. Sign in again to pick up where you left off.</FormAlert>
        </div>
      )}
      <div className="mt-8">
        <SignInForm next={safe} email={email} />
      </div>
    </AuthLayout>
  );
}

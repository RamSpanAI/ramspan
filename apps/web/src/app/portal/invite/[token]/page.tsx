import { InviteForm } from "@/components/portal/auth-forms";
import { AuthHeading, AuthLayout, NextSteps } from "@/components/portal/auth-layout";
import { btn } from "@/components/portal/button";
import { ServiceState } from "@/components/portal/page";
import { firstName } from "@/lib/portal-types";
import { getInvite, PortalError } from "@/lib/portal-api";
import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Your sign-in link" };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let invite: Awaited<ReturnType<typeof getInvite>>;
  try {
    invite = await getInvite(token);
  } catch (e) {
    if (e instanceof PortalError) return <ServiceState retry={`/portal/invite/${encodeURIComponent(token)}`} />;
    throw e;
  }
  if (!invite) {
    return (
      <AuthLayout>
        <AuthHeading
          eyebrow="Your link"
          title="This link has been used or has expired"
          lede="Each link works once and for a limited time. If you already chose a password, sign in. Otherwise, ask for a new sign-in link and the RamSpan team will send one to your email."
        />
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/portal/signin" className={btn({ variant: "primary", size: "lg" })}>
            Sign in
          </Link>
          <Link href="/portal/forgot" className={btn({ variant: "secondary", size: "lg" })}>
            Ask for a new link
          </Link>
        </div>
      </AuthLayout>
    );
  }
  const reset = Boolean(invite.has_password);
  return (
    <AuthLayout
      aside={
        reset ? (
          <>
            <p className="font-display text-balance mb-10 text-[30px] leading-[1.12] text-text sm:text-[34px]">
              Everything is <span className="display-accent">where you left it.</span>
            </p>
            <NextSteps
              title="After you sign in"
              steps={[
                ["Your requests", "Status, live results and messages from the team, as before."],
                ["Your calls", "Upcoming calls with their join links."],
                ["One password", "Browsers that were signed in sign in again with the new password."],
              ]}
            />
          </>
        ) : (
          <>
            <p className="font-display text-balance mb-10 text-[30px] leading-[1.12] text-text sm:text-[34px]">
              Glad to have you <span className="display-accent">on board.</span>
            </p>
            <NextSteps
              title="Once you're in"
              steps={[
                ["See what the team prepared", "Requests and calls the team set up for you are waiting in your portal."],
                ["Describe any setup", "Add GPUs, models and engines whenever you like."],
                ["Deploy the faster engine", "Copy the Dockerfile and run command when a faster engine is ready."],
              ]}
            />
          </>
        )
      }
    >
      {reset ? (
        <AuthHeading
          eyebrow="Sign-in link"
          title={<>Welcome back, {firstName(invite.name)}.</>}
          lede="Choose a new password for your client account. Other browsers signed in to it sign out, and you land in your portal."
        />
      ) : (
        <AuthHeading
          eyebrow="Your invitation"
          title={<>Welcome, {firstName(invite.name)}.</>}
          lede="The RamSpan team opened a client account for you. Choose a password to finish."
        />
      )}
      <dl className="mt-8 divide-y divide-line rounded-[var(--radius-card)] border border-line bg-surface">
        {[
          ["Name", invite.name],
          ["Company", invite.company],
          ["Email", invite.email],
        ].map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-4 px-5 py-3">
            <dt className="eyebrow">{k}</dt>
            <dd className="min-w-0 truncate text-right text-[14.5px] text-text">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-7">
        <InviteForm token={token} email={invite.email} reset={reset} />
      </div>
      {!reset && (
        <p className="mt-6 text-center text-[13px] text-muted">
          Name or company not quite right? Change them in your account once you&apos;re in.
        </p>
      )}
    </AuthLayout>
  );
}

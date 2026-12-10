import { signOutAction } from "@/app/portal/actions";
import { PasswordForm, ProfileForm } from "@/components/portal/account-forms";
import { btn } from "@/components/portal/button";
import { SignOutIcon } from "@/components/portal/icons";
import { Panel, PortalHeader, PortalPage } from "@/components/portal/page";
import { shortDate } from "@/lib/portal-types";
import { requireAccount } from "@/lib/portal-api";
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Account" };

export default async function AccountPage() {
  const account = await requireAccount("/portal/account");
  return (
    <PortalPage narrow>
      <PortalHeader
        eyebrow="Account"
        title="Your account"
        lede={
          <>
            {account.email} · client since {shortDate(account.created_at)}
          </>
        }
      />
      <div className="mt-10 grid gap-8">
        <Section title="Profile" body="How the team knows you. Your company name shows on your requests and calls.">
          <ProfileForm account={account} />
        </Section>
        <Section title="Password" body="Use at least 10 characters. A short phrase you'll remember works well.">
          <PasswordForm email={account.email} />
        </Section>
        <Section title="Sign out" body="Sign out of the client portal in this browser.">
          <form action={signOutAction}>
            <button type="submit" className={btn({ variant: "secondary" })}>
              <SignOutIcon size={16} />
              Sign out
            </button>
          </form>
        </Section>
      </div>
    </PortalPage>
  );
}

function Section({ title, body, children }: { title: string; body: string; children: ReactNode }) {
  return (
    <Panel className="grid gap-6 p-6 sm:p-8 md:grid-cols-[220px_minmax(0,1fr)] md:gap-10">
      <div>
        <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-text">{title}</h2>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">{body}</p>
      </div>
      <div className="min-w-0">{children}</div>
    </Panel>
  );
}

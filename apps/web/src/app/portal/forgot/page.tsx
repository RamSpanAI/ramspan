import { ForgotForm } from "@/components/portal/auth-forms";
import { AuthHeading, AuthLayout, NextSteps } from "@/components/portal/auth-layout";
import { currentAccount } from "@/lib/portal-api";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = { title: "Forgot password" };

export default async function ForgotPage({ searchParams }: { searchParams: Promise<{ email?: string }> }) {
  const { email } = await searchParams;
  if (await currentAccount()) redirect("/portal/account");
  return (
    <AuthLayout
      aside={
        <>
          <p className="font-display text-balance mb-10 text-[30px] leading-[1.12] text-text sm:text-[34px]">
            Back in <span className="display-accent">three steps.</span>
          </p>
          <NextSteps
            title="How it works"
            steps={[
              ["Enter your email", "The one you sign in to the client portal with."],
              ["We send a sign-in link", "The RamSpan team sends it to that email, usually within one working day."],
              ["Choose a new password", "The link opens a page where you set it and land in your portal."],
            ]}
          />
        </>
      }
    >
      <AuthHeading
        eyebrow="Client portal"
        title="Forgot your password?"
        lede="Enter your email and we'll send you a new sign-in link."
      />
      <div className="mt-8">
        <ForgotForm email={email?.slice(0, 254)} />
      </div>
    </AuthLayout>
  );
}

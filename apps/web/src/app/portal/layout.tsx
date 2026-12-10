import { PortalBar } from "@/components/portal/portal-bar";
import { FlashToast, ToastProvider } from "@/components/portal/toast";
import { currentAccount } from "@/lib/portal-api";
import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";

export const metadata: Metadata = {
  title: { default: "Client portal", template: "%s · RamSpan clients" },
  description:
    "Serve more requests on the GPUs you already run. Tell RamSpan your setup and deploy a verified faster engine.",
};

export const dynamic = "force-dynamic";

export default async function PortalLayout({ children }: { children: ReactNode }) {
  const account = await currentAccount();
  return (
    <div className="full-bleed">
      <ToastProvider>
        <Suspense>
          <FlashToast />
        </Suspense>
        {account && <PortalBar company={account.company} />}
        {children}
      </ToastProvider>
    </div>
  );
}

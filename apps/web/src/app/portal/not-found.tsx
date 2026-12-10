import { btn } from "@/components/portal/button";
import { PortalPage } from "@/components/portal/page";
import Link from "next/link";

export default function PortalNotFound() {
  return (
    <PortalPage narrow>
      <div className="py-12 text-center sm:py-20">
        <p className="eyebrow">Client portal</p>
        <h1 className="font-display text-balance mx-auto mt-5 max-w-xl text-[36px] leading-[1.08] text-text sm:text-[46px]">
          This page isn&apos;t in your portal
        </h1>
        <p className="mx-auto mt-4 max-w-md text-[15.5px] leading-relaxed text-muted">
          The link may be out of date, or it belongs to another account. Your requests and calls are one click away.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link href="/portal" className={btn({ variant: "primary" })}>
            Your requests
          </Link>
          <Link href="/portal/calls" className={btn({ variant: "secondary" })}>
            Your calls
          </Link>
        </div>
      </div>
    </PortalPage>
  );
}

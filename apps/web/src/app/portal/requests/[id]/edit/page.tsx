import { btn } from "@/components/portal/button";
import { BackLink, PortalHeader, PortalPage, ServiceState } from "@/components/portal/page";
import { RequestWizard } from "@/components/portal/wizard";
import { attempt, getOptions, getRequest, requireAccount } from "@/lib/portal-api";
import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Edit request" };

export default async function EditRequestPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  // "?step=goals" opens the goals step, e.g. to add a target
  const goals = (await searchParams).step === "goals";
  await requireAccount(`/portal/requests/${id}/edit`);
  const request = await attempt(getRequest(id));
  if (!request) return <ServiceState retry={`/portal/requests/${id}/edit`} />;
  const options = await getOptions();
  if (!options) return <ServiceState retry={`/portal/requests/${id}/edit`} />;
  return (
    <PortalPage narrow>
      <BackLink href={`/portal/requests/${id}`}>Back to the request</BackLink>
      <PortalHeader eyebrow="Edit request" title={request.title} />
      <div className="mt-8">
        {request.can_edit ? (
          <RequestWizard
            options={options}
            edit={{ id, setup: request.setup, notes: request.notes ?? "", step: goals ? 4 : undefined }}
          />
        ) : (
          <div className="rounded-[var(--radius-card)] border border-line bg-surface p-8">
            <p className="text-[16px] font-semibold text-text">This setup is pinned now</p>
            <p className="mt-2 max-w-lg text-[14.5px] leading-relaxed text-muted">
              Once a request is accepted, its setup stays fixed so every result compares like with like. To change it,
              book a call or send a new request.
            </p>
            <div className="mt-6 flex flex-wrap gap-2">
              <Link href={`/portal/calls/book?request=${id}`} className={btn({ variant: "primary" })}>
                Book a call
              </Link>
              <Link href="/portal/requests/new" className={btn({ variant: "secondary" })}>
                New request
              </Link>
            </div>
          </div>
        )}
      </div>
    </PortalPage>
  );
}

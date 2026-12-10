import { BackLink, PortalHeader, PortalPage, ServiceState } from "@/components/portal/page";
import { RequestWizard } from "@/components/portal/wizard";
import { getOptions, requireAccount } from "@/lib/portal-api";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "New request" };

export default async function NewRequestPage() {
  await requireAccount("/portal/requests/new");
  const options = await getOptions();
  if (!options) return <ServiceState retry="/portal/requests/new" />;
  return (
    <PortalPage narrow>
      <BackLink href="/portal">Your requests</BackLink>
      <PortalHeader
        eyebrow="New request"
        title="Describe your setup"
        lede="Four short steps. Your answers are saved in this browser as you go, so you can finish later."
      />
      <div className="mt-8">
        <RequestWizard options={options} />
      </div>
    </PortalPage>
  );
}

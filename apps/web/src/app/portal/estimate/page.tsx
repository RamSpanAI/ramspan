import { SavingsEstimate } from "@/components/portal/estimate";
import { BackLink, PortalHeader, PortalPage, ServiceState } from "@/components/portal/page";
import { fromQuery } from "@/lib/estimate";
import { getOptions, requireAccount } from "@/lib/portal-api";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Savings" };

type Query = Record<string, string | string[] | undefined>;

export default async function EstimatePage({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const pairs = Object.entries(query).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : v ? [[k, v]] : []));
  const search = new URLSearchParams(pairs).toString();
  const here = `/portal/estimate${search ? `?${search}` : ""}`;
  await requireAccount(here);
  const options = await getOptions();
  if (!options) return <ServiceState retry={here} />;

  // only the form's own GPU and engine choices
  const initial = fromQuery(query);
  if (initial.gpu && !options.gpus.some((g) => g.id === initial.gpu)) delete initial.gpu;
  if (initial.engine && !options.engines.some((e) => e.id === initial.engine)) delete initial.engine;
  const request = typeof query.request === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(query.request) ? query.request : null;

  return (
    <PortalPage>
      {request && <BackLink href={`/portal/requests/${request}`}>Back to the request</BackLink>}
      <PortalHeader
        eyebrow="Savings"
        title={
          <>
            What reaching your target <span className="display-accent">saves you</span>
          </>
        }
        lede="Enter your GPUs, what one GPU-hour costs you and the extra capacity you are aiming for. We work out what reaching that target saves, at your own price."
      />
      <div className="mt-8 sm:mt-10">
        <SavingsEstimate options={options} initial={initial} request={request} />
      </div>
    </PortalPage>
  );
}

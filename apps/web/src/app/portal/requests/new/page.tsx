import { BackLink, PortalHeader, PortalPage, ServiceState } from "@/components/portal/page";
import { RequestWizard, type Prefill } from "@/components/portal/wizard";
import { fromQuery, TARGET_MAX, TARGET_MIN } from "@/lib/estimate";
import { getOptions, requireAccount } from "@/lib/portal-api";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "New request" };

type Query = Record<string, string | string[] | undefined>;

/** A setup and target handed over by the Savings page: only the form's own GPU and engine choices. */
function prefillFrom(query: Query, gpus: string[], engines: string[]): Prefill | undefined {
  if (query.from !== "estimate") return undefined;
  const { gpu, gpuOther, count, model, engine, engineOther, target } = fromQuery(query);
  const out: Prefill = {
    gpu: gpu && gpus.includes(gpu) ? gpu : undefined,
    gpuOther: gpu === "other" ? gpuOther : undefined,
    count: count && Number(count) >= 1 && Number(count) <= 100_000 ? count : undefined,
    model,
    engine: engine && engines.includes(engine) ? engine : undefined,
    engineOther: engine === "other" ? engineOther : undefined,
    target: target && Number(target) >= TARGET_MIN && Number(target) <= TARGET_MAX ? target : undefined,
  };
  return Object.values(out).some(Boolean) ? out : undefined;
}

export default async function NewRequestPage({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const pairs = Object.entries(query).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : v ? [[k, v]] : []));
  const search = new URLSearchParams(pairs).toString();
  const here = `/portal/requests/new${search ? `?${search}` : ""}`;
  await requireAccount(here);
  const options = await getOptions();
  if (!options) return <ServiceState retry={here} />;
  const prefill = prefillFrom(
    query,
    options.gpus.map((g) => g.id),
    options.engines.map((e) => e.id),
  );
  return (
    <PortalPage narrow>
      <BackLink href={prefill ? "/portal/estimate" : "/portal"}>{prefill ? "Your savings" : "Your requests"}</BackLink>
      <PortalHeader
        eyebrow="New request"
        title="Describe your setup"
        lede="Four short steps. Your answers are saved in this browser as you go, so you can finish later."
      />
      <div className="mt-8">
        <RequestWizard options={options} prefill={prefill} />
      </div>
    </PortalPage>
  );
}

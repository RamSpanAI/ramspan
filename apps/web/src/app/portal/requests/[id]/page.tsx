import { ServiceState } from "@/components/portal/page";
import { RequestDetailView } from "@/components/portal/request-detail";
import { attempt, getOptions, getRequest, listBookings, requireAccount } from "@/lib/portal-api";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Request" };

export default async function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const here = `/portal/requests/${id}`;
  await requireAccount(here);
  const data = await attempt(Promise.all([getRequest(id), getOptions(), listBookings(here)]));
  if (!data) return <ServiceState retry={here} />;
  const [request, options, calls] = data;
  return <RequestDetailView r={request} options={options} calls={calls} />;
}

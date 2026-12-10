import { PortalDashboard } from "@/components/portal/dashboard";
import { PortalLanding } from "@/components/portal/landing";
import { ServiceState } from "@/components/portal/page";
import { attempt, currentAccount, getOptions, listBookings, listRequests } from "@/lib/portal-api";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Client portal",
  description: "Serve more requests on the GPUs you already run.",
};

export default async function PortalHome() {
  const [account, options] = await Promise.all([currentAccount(), getOptions()]);
  const profile = options?.open_profiles[0] ?? null;
  if (!account) return <PortalLanding profile={profile} />;
  const data = await attempt(Promise.all([listRequests("/portal"), listBookings("/portal")]));
  if (!data) return <ServiceState retry="/portal" />;
  const [requests, bookings] = data;
  return <PortalDashboard account={account} requests={requests} bookings={bookings} profile={profile} />;
}

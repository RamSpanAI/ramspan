import { BookingPicker } from "@/components/portal/booking-picker";
import { btn } from "@/components/portal/button";
import { BackLink, PortalHeader, PortalPage, ServiceState } from "@/components/portal/page";
import { attempt, getSlots, listBookings, listRequests, requireAccount, upcoming } from "@/lib/portal-api";
import { isClosed, withinDays } from "@/lib/portal-types";
import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Book a call" };

export default async function BookPage({
  searchParams,
}: {
  searchParams: Promise<{ reschedule?: string; request?: string }>;
}) {
  const { reschedule, request } = await searchParams;
  const query = reschedule
    ? `?reschedule=${encodeURIComponent(reschedule)}`
    : request
      ? `?request=${encodeURIComponent(request)}`
      : "";
  const here = `/portal/calls/book${query}`;
  await requireAccount(here);
  const data = await attempt(Promise.all([getSlots(), listBookings(here), listRequests(here)]));
  if (!data) return <ServiceState retry={here} />;
  const [booking, bookings, requests] = data;
  const slots = withinDays(booking.slots, Math.max(1, booking.settings.horizon_days) + 1);
  const moving = reschedule ? bookings.find((b) => b.id === reschedule) : undefined;

  if (reschedule && (!moving || moving.status !== "booked")) {
    return (
      <PortalPage narrow>
        <BackLink href="/portal/calls">Your calls</BackLink>
        <PortalHeader
          eyebrow="Reschedule"
          title="This call has already moved on"
          lede="It was cancelled or has finished. You can book a fresh time whenever it suits you."
          actions={
            <Link href="/portal/calls/book" className={btn({ variant: "primary" })}>
              Book a call
            </Link>
          }
        />
      </PortalPage>
    );
  }

  return (
    <PortalPage>
      <BackLink href={moving ? "/portal/calls" : "/portal"}>{moving ? "Your calls" : "Back"}</BackLink>
      <PortalHeader
        eyebrow={moving ? "Reschedule" : "Book a call"}
        title={moving ? "Choose a new time" : "Talk to the RamSpan team"}
        lede={
          moving
            ? "Pick any open time below. Your current slot stays booked until you confirm the new one."
            : "Pick a time that suits you. We'll go through your setup, your results and how to roll out a faster engine."
        }
      />
      <BookingPicker
        slots={slots}
        settings={booking.settings}
        requests={requests.filter((r) => !isClosed(r.status)).map((r) => ({ id: r.id, title: r.title }))}
        initialRequest={request}
        reschedule={moving}
        upcomingCount={upcoming(bookings).length}
        requestTitles={Object.fromEntries(requests.map((r) => [r.id, r.title]))}
      />
    </PortalPage>
  );
}

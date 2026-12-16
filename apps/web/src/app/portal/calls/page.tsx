import { cancelCallAction } from "@/app/portal/actions";
import { btn } from "@/components/portal/button";
import { UpcomingCall } from "@/components/portal/call-card";
import { CalendarIcon, PlusIcon } from "@/components/portal/icons";
import { Panel, PortalHeader, PortalPage, SectionTitle, ServiceState } from "@/components/portal/page";
import { CallWhen } from "@/components/portal/time";
import { Pill } from "@/components/ui";
import { attempt, listBookings, listRequests, requireAccount, upcoming } from "@/lib/portal-api";
import { isChangeable, type Booking } from "@/lib/portal-types";
import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Calls" };

const PAST: Record<Booking["status"], { label: string; tone: "ok" | "neutral" | "warn" }> = {
  done: { label: "Done", tone: "ok" },
  booked: { label: "Ended", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  no_show: { label: "Missed", tone: "warn" },
};

export default async function CallsPage() {
  await requireAccount("/portal/calls");
  const data = await attempt(Promise.all([listBookings("/portal/calls"), listRequests("/portal/calls")]));
  if (!data) return <ServiceState retry="/portal/calls" />;
  const [bookings, requests] = data;
  const titles = new Map(requests.map((x) => [x.id, x.title]));
  const next = upcoming(bookings);
  const past = bookings.filter((b) => !next.includes(b));
  return (
    <PortalPage>
      <PortalHeader
        eyebrow="Calls"
        title="Calls with the team"
        lede="Talk through your setup, your results and your rollout. Times show in your own time zone."
        actions={
          <Link href="/portal/calls/book" className={btn({ variant: "primary" })}>
            <PlusIcon size={16} />
            Book a call
          </Link>
        }
      />

      <section aria-labelledby="upcoming-title" className="mt-10">
        <SectionTitle id="upcoming-title" title="Upcoming" count={next.length} />
        {next.length ? (
          <ul className="space-y-4">
            {next.map((b) => (
              <li key={b.id}>
                <Panel as="div" className="p-5 sm:p-6">
                  <UpcomingCall
                    call={b}
                    cancel={cancelCallAction.bind(null, b.id, "/portal/calls")}
                    changeable={isChangeable(b)}
                    requestTitle={b.request_id ? titles.get(b.request_id) : null}
                    layout="row"
                  />
                </Panel>
              </li>
            ))}
          </ul>
        ) : (
          <div className="flex flex-col items-center rounded-[var(--radius-card)] border border-dashed border-line-strong bg-surface/50 px-6 py-12 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-2 text-text">
              <CalendarIcon size={22} />
            </span>
            <p className="font-display mt-5 text-[24px] text-text">Your calendar with us is clear</p>
            <p className="mx-auto mt-2 max-w-md text-[14.5px] leading-relaxed text-muted">
              Book a call to talk through your setup, go through results or plan a rollout. It takes a minute to pick a
              time.
            </p>
            <Link href="/portal/calls/book" className={btn({ variant: "primary", className: "mt-7" })}>
              Pick a time
            </Link>
          </div>
        )}
      </section>

      {past.length > 0 && (
        <section aria-labelledby="past-title" className="mt-14">
          <SectionTitle id="past-title" title="Past calls" count={past.length} />
          <Panel as="div">
            <ul className="divide-y divide-line">
              {past.map((b) => (
                <li key={b.id} className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:gap-6 sm:px-6">
                  <div className="min-w-0 flex-1">
                    <p className="text-[14.5px] text-text">
                      <CallWhen start={b.starts_at} end={b.ends_at} />
                    </p>
                    <p className="mt-0.5 truncate text-[13px] text-muted">
                      {b.topic ?? "Call with the RamSpan team"}
                      {b.request_id && titles.get(b.request_id) ? ` · ${titles.get(b.request_id)}` : ""}
                    </p>
                  </div>
                  {/* on phones the pill keeps its own width under the text */}
                  <span className="self-start sm:self-auto">
                    <Pill tone={PAST[b.status].tone} dot>
                      {b.status === "cancelled" && b.cancelled_by === "client"
                        ? "You cancelled"
                        : b.status === "cancelled" && b.cancelled_by === "team"
                          ? "Cancelled by the team"
                          : PAST[b.status].label}
                    </Pill>
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
        </section>
      )}
    </PortalPage>
  );
}

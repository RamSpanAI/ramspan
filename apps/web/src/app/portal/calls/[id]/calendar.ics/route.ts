import { buildIcs, CLIENT_PRODID, clientCallEvent, icsFileName } from "@/lib/calendar";
import { clientApi, PortalError, sessionEndedPath, sessionToken } from "@/lib/portal-api";
import { isUpcoming, type Booking, type RequestSummary } from "@/lib/portal-types";

/** A relative Location keeps the address the visitor used, whatever host the server sees. */
function goTo(location: string): Response {
  return new Response(null, { status: 303, headers: { location, "cache-control": "no-store" } });
}

/**
 * The calendar file for one of the signed-in client's upcoming calls. Calendar apps import it as one event
 * whose UID stays the same, so adding the call again after a move updates the entry. Calls that ended or were
 * cancelled lead back to the calls page.
 */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const back = "/portal/calls";
  if (!(await sessionToken())) return goTo(`/portal/signin?next=${encodeURIComponent(back)}`);

  let bookings: Booking[];
  try {
    bookings = (await clientApi<{ bookings: Booking[] }>("GET", "/bookings")).bookings;
  } catch (e) {
    if (e instanceof PortalError && e.code === "signed_out") return goTo(sessionEndedPath(back, "ended"));
    if (e instanceof PortalError && e.code === "account_disabled") return goTo(sessionEndedPath(back, "paused"));
    return new Response("The calendar file is a moment away. Try again shortly.", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "retry-after": "10" },
    });
  }
  const call = bookings.find((b) => b.id === id);
  if (!call || !isUpcoming(call)) return goTo(back);

  let requestTitle: string | null = null;
  if (call.request_id) {
    try {
      const { requests } = await clientApi<{ requests: RequestSummary[] }>("GET", "/requests");
      requestTitle = requests.find((r) => r.id === call.request_id)?.title ?? null;
    } catch {
      // the file reads well without the request's title
    }
  }

  const ics = buildIcs(clientCallEvent(call, requestTitle), { prodId: CLIENT_PRODID });
  return new Response(ics, {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "content-disposition": `attachment; filename="${icsFileName(call.starts_at, call.client_timezone)}"`,
      "cache-control": "no-store",
    },
  });
}

/** Calendar entries for a booked call: an iCalendar file (RFC 5545) and links that open Google Calendar or
 *  Outlook.com with the call filled in. Plain functions without imports, so the server route, the browser and
 *  the unit tests (node --test) all use the same code. */

export type CalendarEvent = {
  /** Stable across downloads, so a calendar app updates its entry instead of adding a second one. */
  uid: string;
  start: string;
  end: string;
  title: string;
  description: string;
  /** The join link, when there is one. */
  location?: string | null;
  /** The call's page on the site. */
  url?: string | null;
  /** Grows whenever the call changes, so calendar apps take the newer copy. */
  sequence: number;
};

/** "2026-12-11T08:30:00.000Z" → "20261211T083000Z" (UTC, basic format). */
export function utcBasic(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new Error(`not a time: ${iso}`);
  return d
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z")
    .replace(/[-:]/g, "");
}

/** "2026-12-11T08:30:00Z": whole seconds in UTC, the form Outlook.com reads. */
export function utcExtended(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new Error(`not a time: ${iso}`);
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** Seconds from when a call was booked to its last change: 0 for a fresh booking, larger after every move. */
export function sequenceFrom(createdAt: string | null | undefined, updatedAt: string | null | undefined): number {
  const created = Date.parse(createdAt ?? "");
  const updated = Date.parse(updatedAt ?? "");
  if (Number.isNaN(created) || Number.isNaN(updated)) return 0;
  // SEQUENCE is a 32-bit integer
  return Math.min(2_147_483_647, Math.max(0, Math.floor((updated - created) / 1000)));
}

/** A TEXT value: backslash, semicolon and comma escaped, line breaks as \n, other control characters dropped. */
export function escapeText(value: string): string {
  return (
    value
      .replace(/\\/g, "\\\\")
      .replace(/;/g, "\\;")
      .replace(/,/g, "\\,")
      .replace(/\r\n|\r|\n/g, "\\n")
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
  );
}

const encoder = new TextEncoder();

/** Folds a content line at 75 octets: each further line starts with one space. Never splits a character. */
export function foldLine(line: string): string {
  const parts: string[] = [];
  let current = "";
  let octets = 0;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    // the first line holds 75 octets; each continuation line holds its leading space and 74 more
    const limit = parts.length === 0 ? 75 : 74;
    if (octets + size > limit) {
      parts.push(current);
      current = "";
      octets = 0;
    }
    current += ch;
    octets += size;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

/** The whole .ics file: one VEVENT in a VCALENDAR, CRLF line ends, lines folded at 75 octets. */
export function buildIcs(event: CalendarEvent, options: { prodId: string; now?: Date }): string {
  const stamp = utcBasic((options.now ?? new Date()).toISOString());
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${options.prodId}`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${event.uid}`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${utcBasic(event.start)}`,
    `DTEND:${utcBasic(event.end)}`,
    `SEQUENCE:${Math.max(0, Math.floor(event.sequence))}`,
    `SUMMARY:${escapeText(event.title)}`,
    `DESCRIPTION:${escapeText(event.description)}`,
    ...(event.location ? [`LOCATION:${escapeText(event.location)}`] : []),
    ...(event.url ? [`URL:${event.url}`] : []),
    "STATUS:CONFIRMED",
    "TRANSP:OPAQUE",
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

/** Query strings with %20 for spaces: Outlook.com shows a "+" literally. */
function query(params: [string, string][]): string {
  return params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
}

/** Google Calendar's new-event page with everything filled in; the person only presses Save. */
export function googleCalendarUrl(event: CalendarEvent): string {
  const params: [string, string][] = [
    ["action", "TEMPLATE"],
    ["text", event.title],
    ["dates", `${utcBasic(event.start)}/${utcBasic(event.end)}`],
    ["details", event.description],
  ];
  if (event.location) params.push(["location", event.location]);
  return `https://calendar.google.com/calendar/render?${query(params)}`;
}

/** Outlook.com's new-event page with everything filled in. The body is read as HTML, so line breaks become <br>;
 *  an "&" in the subject cuts it short there, so it becomes the full-width "＆". */
export function outlookCalendarUrl(event: CalendarEvent): string {
  const params: [string, string][] = [
    ["path", "/calendar/action/compose"],
    ["rru", "addevent"],
    ["subject", event.title.replace(/&/g, "＆")],
    ["startdt", utcExtended(event.start)],
    ["enddt", utcExtended(event.end)],
    ["body", event.description.replace(/\r\n|\r|\n/g, "<br>")],
  ];
  if (event.location) params.push(["location", event.location]);
  return `https://outlook.live.com/calendar/0/deeplink/compose?${query(params)}`;
}

/** "2026-12-11" for a time in a zone (UTC when the zone is unknown), for file names. */
export function dayStamp(iso: string, timeZone?: string | null): string {
  const d = new Date(iso);
  const format = (tz: string) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  try {
    return format(timeZone || "UTC");
  } catch {
    return format("UTC");
  }
}

/* ── The client's own calls ──────────────────────────────────────────────────────────────────────── */

export const SITE_ORIGIN = "https://ramspan.com";
export const PORTAL_CALLS_URL = `${SITE_ORIGIN}/portal/calls`;
export const CLIENT_PRODID = "-//RamSpan//Client portal//EN";

export type CallForCalendar = {
  id: string;
  starts_at: string;
  ends_at: string;
  topic?: string | null;
  meeting_link?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
};

/** A client's call as their calendar shows it. */
export function clientCallEvent(call: CallForCalendar, requestTitle?: string | null): CalendarEvent {
  const lines: string[] = [];
  if (call.topic?.trim()) lines.push(`Topic: ${call.topic.trim()}`);
  if (requestTitle?.trim()) lines.push(`Request: ${requestTitle.trim()}`);
  if (call.meeting_link) {
    lines.push(`Join: ${call.meeting_link}`);
    lines.push("", `Your calls: ${PORTAL_CALLS_URL}`);
  } else {
    lines.push(`The join link appears in your portal before the call: ${PORTAL_CALLS_URL}`);
  }
  return {
    uid: `${call.id}@ramspan.com`,
    start: call.starts_at,
    end: call.ends_at,
    title: "Call with the RamSpan team",
    description: lines.join("\n"),
    location: call.meeting_link || null,
    url: PORTAL_CALLS_URL,
    sequence: sequenceFrom(call.created_at, call.updated_at),
  };
}

/** Where the signed-in client downloads a call's .ics file. */
export function clientIcsPath(id: string): string {
  return `/portal/calls/${encodeURIComponent(id)}/calendar.ics`;
}

/** "RamSpan-call-2026-12-11.ics" */
export function icsFileName(start: string, timeZone?: string | null): string {
  return `RamSpan-call-${dayStamp(start, timeZone)}.ics`;
}

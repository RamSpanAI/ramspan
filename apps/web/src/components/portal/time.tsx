"use client";

import { btn } from "@/components/portal/button";
import { CalendarIcon } from "@/components/portal/icons";
import { useSyncExternalStore } from "react";

const noop = () => () => {};

/** The browser's time zone. The server renders UTC; the browser switches after hydration, without a mismatch. */
export function useTimeZone(): string {
  return useSyncExternalStore(
    noop,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    () => "UTC",
  );
}

export function fmt(iso: string, tz: string, opts: Intl.DateTimeFormatOptions): string {
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone: tz, ...opts }).format(new Date(iso));
  } catch {
    return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...opts }).format(new Date(iso));
  }
}

export const dayLong = (iso: string, tz: string) => fmt(iso, tz, { weekday: "long", day: "numeric", month: "long" });
export const dayShort = (iso: string, tz: string) => fmt(iso, tz, { weekday: "short", day: "numeric", month: "short" });
export const clock = (iso: string, tz: string) =>
  fmt(iso, tz, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** "GMT+1" style label for a zone at a given moment. */
export function zoneShort(tz: string, at = new Date().toISOString()): string {
  try {
    const part = new Intl.DateTimeFormat("en-GB", { timeZone: tz, timeZoneName: "short" })
      .formatToParts(new Date(at))
      .find((p) => p.type === "timeZoneName");
    return part?.value ?? tz;
  } catch {
    return tz;
  }
}

export function zoneCity(tz: string): string {
  return (tz.split("/").pop() ?? tz).replace(/_/g, " ");
}

/** "Thursday 11 December · 16:00–16:30" in the viewer's zone. */
export function CallWhen({ start, end, variant = "line" }: { start: string; end: string; variant?: "line" | "stack" }) {
  const tz = useTimeZone();
  if (variant === "stack") {
    return (
      <span suppressHydrationWarning>
        <span className="block text-[16px] font-semibold text-text">{dayLong(start, tz)}</span>
        <span className="num mt-0.5 block font-mono text-[13.5px] text-muted">
          {clock(start, tz)}–{clock(end, tz)} <span className="text-faint">{zoneShort(tz, start)}</span>
        </span>
      </span>
    );
  }
  return (
    <span suppressHydrationWarning>
      {dayLong(start, tz)} · {clock(start, tz)}–{clock(end, tz)} {zoneShort(tz, start)}
    </span>
  );
}

/** A calendar date tile: weekday, day, month. */
export function DateTile({ at, muted }: { at: string; muted?: boolean }) {
  const tz = useTimeZone();
  return (
    <span
      suppressHydrationWarning
      className={
        "flex h-[68px] w-[60px] shrink-0 flex-col items-center justify-center rounded-[12px] border " +
        (muted ? "border-line bg-surface-2 text-muted" : "border-accent/30 bg-accent-quiet text-accent-ink")
      }
    >
      <span className="font-mono text-[10.5px] uppercase tracking-[0.12em]">{fmt(at, tz, { weekday: "short" })}</span>
      <span className="num font-display text-[26px] leading-none">{fmt(at, tz, { day: "numeric" })}</span>
      <span className="font-mono text-[10.5px] uppercase tracking-[0.12em]">{fmt(at, tz, { month: "short" })}</span>
    </span>
  );
}

/* ── Add to calendar: an .ics file made in the browser ───────────────────────────────────────────── */

const icsTime = (iso: string) =>
  new Date(iso)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
const icsText = (s: string) =>
  s
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/([,;])/g, "\\$1");

export function icsFor(call: {
  id: string;
  starts_at: string;
  ends_at: string;
  topic?: string | null;
  meeting_link?: string | null;
}): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//RamSpan//Client portal//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${call.id}@ramspan.com`,
    `DTSTAMP:${icsTime(new Date().toISOString())}`,
    `DTSTART:${icsTime(call.starts_at)}`,
    `DTEND:${icsTime(call.ends_at)}`,
    `SUMMARY:${icsText("Call with RamSpan")}`,
    `DESCRIPTION:${icsText(
      [
        call.topic,
        call.meeting_link
          ? `Join: ${call.meeting_link}`
          : "The join link appears in your RamSpan portal before the call.",
      ]
        .filter(Boolean)
        .join("\n"),
    )}`,
    ...(call.meeting_link ? [`URL:${call.meeting_link}`, `LOCATION:${icsText(call.meeting_link)}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.join("\r\n");
}

export function AddToCalendar({
  call,
  size = "sm",
  variant = "secondary",
}: {
  call: { id: string; starts_at: string; ends_at: string; topic?: string | null; meeting_link?: string | null };
  size?: "sm" | "md" | "lg";
  variant?: "secondary" | "quiet" | "primary";
}) {
  return (
    <button
      type="button"
      className={btn({ variant, size })}
      onClick={() => {
        const blob = new Blob([icsFor(call)], { type: "text/calendar;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "ramspan-call.ics";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }}
    >
      <CalendarIcon size={15} />
      Add to calendar
    </button>
  );
}

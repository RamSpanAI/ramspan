"use client";

import { bookCallAction } from "@/app/portal/actions";
import { btn } from "@/components/portal/button";
import { Field, FormAlert, inputClass, Spinner, TextArea } from "@/components/portal/form";
import { ArrowRight, CalendarIcon, CheckIcon, ClockIcon, GlobeIcon, VideoIcon } from "@/components/portal/icons";
import {
  AddToCalendar,
  CallWhen,
  clock,
  dayLong,
  dayShort,
  fmt,
  useTimeZone,
  zoneCity,
  zoneShort,
} from "@/components/portal/time";
import type { Booking, BookingSettings, Slot } from "@/lib/portal-types";
import clsx from "clsx";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";

const dayKey = (iso: string, tz: string) => fmt(iso, tz, { year: "numeric", month: "2-digit", day: "2-digit" });

const noop = () => () => {};

/** Every IANA zone the browser knows. The server and the browser can ship different lists, so the full list
 *  appears only after hydration. */
function allZones(current: string, mounted: boolean): string[] {
  if (!mounted) return [current];
  let zones: string[] = [];
  try {
    zones = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  } catch {
    zones = [];
  }
  if (!zones.includes("UTC")) zones = ["UTC", ...zones];
  if (!zones.includes(current)) zones = [current, ...zones];
  return zones;
}

export function BookingPicker({
  slots,
  settings,
  requests,
  initialRequest,
  reschedule,
  upcomingCount,
}: {
  slots: Slot[];
  settings: BookingSettings;
  requests: { id: string; title: string }[];
  initialRequest?: string;
  reschedule?: Booking;
  upcomingCount: number;
}) {
  const detected = useTimeZone();
  const mounted = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
  const [chosenTz, setTz] = useState<string | null>(null);
  const tz = chosenTz ?? detected;
  const [day, setDay] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [topic, setTopic] = useState("");
  const [requestId, setRequestId] = useState(initialRequest ?? "");
  const [error, setError] = useState<string | null>(null);
  const [booked, setBooked] = useState<Booking | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const [taken, setTaken] = useState<string[]>([]);
  const summary = useRef<HTMLElement>(null);
  const [summaryInView, setSummaryInView] = useState(false);
  useEffect(() => {
    const el = summary.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setSummaryInView(entry.isIntersecting), { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, [booked]);

  const open = useMemo(() => slots.filter((s) => !taken.includes(s.starts_at)), [slots, taken]);
  const days = useMemo(() => {
    const map = new Map<string, Slot[]>();
    for (const s of open) {
      const k = dayKey(s.starts_at, tz);
      map.set(k, [...(map.get(k) ?? []), s]);
    }
    return [...map.entries()];
  }, [open, tz]);
  const activeDay = day && days.some(([k]) => k === day) ? day : (days[0]?.[0] ?? null);
  const daySlots = days.find(([k]) => k === activeDay)?.[1] ?? [];
  const chosen = open.find((s) => s.starts_at === slot) ?? null;
  const atLimit = !reschedule && upcomingCount >= 2;

  const groups: [string, Slot[]][] = [
    ["Morning", daySlots.filter((s) => Number(clock(s.starts_at, tz).slice(0, 2)) < 12)],
    [
      "Afternoon",
      daySlots.filter((s) => {
        const h = Number(clock(s.starts_at, tz).slice(0, 2));
        return h >= 12 && h < 17;
      }),
    ],
    ["Evening", daySlots.filter((s) => Number(clock(s.starts_at, tz).slice(0, 2)) >= 17)],
  ];

  const confirm = () => {
    if (!chosen) {
      setError("Choose a time first.");
      return;
    }
    setError(null);
    start(async () => {
      const out = await bookCallAction({
        starts_at: chosen.starts_at,
        topic,
        request_id: requestId,
        client_timezone: tz,
        reschedule: reschedule?.id,
      });
      if (out.ok) {
        setBooked(out.booking);
        router.refresh();
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else if (out.code === "slot_unavailable") {
        setTaken((t) => [...t, chosen.starts_at]);
        setSlot(null);
        setError("Someone booked that time a moment ago. Pick another; the times below are current.");
      } else if (out.code === "signed_out") {
        router.push(`/portal/signin?next=${encodeURIComponent("/portal/calls/book")}&ended=1`);
      } else {
        setError(out.message);
      }
    });
  };

  if (booked) return <Booked booking={booked} moved={Boolean(reschedule)} />;

  if (!days.length) {
    return (
      <div className="mt-8 rounded-[var(--radius-card)] border border-dashed border-line-strong bg-surface/60 px-6 py-14 text-center">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-surface-2 text-text">
          <CalendarIcon size={22} />
        </span>
        <p className="font-display mt-5 text-[24px] text-text">New times open every day</p>
        <p className="mx-auto mt-2 max-w-md text-[14.5px] leading-relaxed text-muted">
          Every slot in the next {settings.horizon_days} days is booked right now. Check back tomorrow, or add a note to
          one of your requests and the team will suggest a time.
        </p>
        <Link href="/portal" className={btn({ variant: "secondary", className: "mt-7" })}>
          Back to your requests
        </Link>
      </div>
    );
  }

  return (
    <div className="mt-8 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <section
        aria-labelledby="pick-title"
        className="min-w-0 rounded-[var(--radius-card)] border border-line bg-surface"
        style={{ boxShadow: "var(--shadow)" }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4 sm:px-6">
          <h2 id="pick-title" className="text-[16px] font-semibold text-text">
            Pick a day and time
          </h2>
          <label className="flex min-w-0 items-center gap-2 text-[13px] text-muted">
            <GlobeIcon size={15} className="shrink-0" />
            <span className="sr-only">Time zone</span>
            <select
              value={tz}
              onChange={(e) => setTz(e.target.value)}
              className="h-9 min-w-0 max-w-[220px] cursor-pointer truncate rounded-[8px] border border-line-strong bg-surface px-2.5 text-[13px] text-text hover:border-text/35"
            >
              {allZones(tz, mounted).map((z) => (
                <option key={z} value={z}>
                  {z === detected ? `${zoneCity(z)} (your time zone)` : z.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="border-b border-line px-5 py-5 sm:px-6">
          <p className="eyebrow mb-3" id="days-label">
            Days with open times
          </p>
          <div
            role="group"
            aria-labelledby="days-label"
            className="table-scroll -mx-5 flex gap-2 overflow-x-auto px-5 pb-1 sm:-mx-6 sm:px-6"
          >
            {days.map(([k, list]) => {
              const on = k === activeDay;
              const at = list[0].starts_at;
              return (
                <button
                  key={k}
                  type="button"
                  data-day
                  aria-pressed={on}
                  onClick={() => {
                    setDay(k);
                    setSlot(null);
                  }}
                  className={clsx(
                    "flex w-[78px] shrink-0 flex-col items-center rounded-[12px] border px-2 pb-2.5 pt-2 transition-colors",
                    on
                      ? "border-accent bg-accent text-on-accent"
                      : "border-line-strong bg-surface text-text hover:border-text/35 hover:bg-surface-2",
                  )}
                >
                  <span
                    className={clsx(
                      "font-mono text-[10.5px] uppercase tracking-[0.12em]",
                      on ? "text-on-accent/80" : "text-muted",
                    )}
                  >
                    {fmt(at, tz, { weekday: "short" })}
                  </span>
                  <span className="num font-display text-[24px] leading-tight">{fmt(at, tz, { day: "numeric" })}</span>
                  <span className={clsx("text-[11px]", on ? "text-on-accent/80" : "text-muted")}>
                    {fmt(at, tz, { month: "short" })}
                  </span>
                  <span
                    className={clsx(
                      "num mt-1.5 rounded-full px-1.5 font-mono text-[10.5px] leading-[1.6]",
                      on ? "bg-on-accent/20 text-on-accent" : "bg-surface-2 text-muted",
                    )}
                  >
                    {list.length} open
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="px-5 py-6 sm:px-6">
          {activeDay && (
            <p className="mb-5 text-[15px] font-semibold text-text">
              {dayLong(daySlots[0].starts_at, tz)}
              <span className="ml-2 text-[13px] font-normal text-muted">
                {daySlots.length} open time{daySlots.length === 1 ? "" : "s"} · {zoneShort(tz, daySlots[0].starts_at)}
              </span>
            </p>
          )}
          <div className="space-y-6">
            {groups
              .filter(([, list]) => list.length)
              .map(([name, list]) => (
                <div key={name} role="group" aria-label={name}>
                  <p className="eyebrow mb-2.5">{name}</p>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 xl:grid-cols-5">
                    {list.map((s) => {
                      const on = s.starts_at === slot;
                      return (
                        <button
                          key={s.starts_at}
                          type="button"
                          data-slot
                          aria-pressed={on}
                          onClick={() => {
                            setSlot(s.starts_at);
                            setError(null);
                          }}
                          className={clsx(
                            "num h-11 rounded-[10px] border font-mono text-[14px] transition-colors",
                            on
                              ? "border-accent bg-accent text-on-accent shadow-[0_6px_18px_-8px_var(--accent)]"
                              : "border-line-strong bg-surface text-text hover:border-accent/60 hover:bg-accent-quiet/40",
                          )}
                        >
                          {clock(s.starts_at, tz)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
          </div>
        </div>
      </section>

      <aside
        ref={summary}
        aria-labelledby="summary-title"
        className="scroll-mt-24 rounded-[var(--radius-card)] border border-line bg-surface lg:sticky lg:top-24"
        style={{ boxShadow: "var(--shadow)" }}
      >
        <div className="border-b border-line px-6 py-5">
          <p id="summary-title" className="eyebrow">
            {reschedule ? "Your new time" : "Your call"}
          </p>
          <div className="mt-3 min-h-[52px]" aria-live="polite">
            {chosen ? (
              <CallWhen start={chosen.starts_at} end={chosen.ends_at} variant="stack" />
            ) : (
              <p className="text-[15px] text-muted">Choose a day and a time.</p>
            )}
          </div>
          <ul className="mt-4 space-y-1.5 text-[13px] text-muted">
            <li className="flex items-center gap-2">
              <ClockIcon size={15} /> {settings.slot_minutes} minutes
            </li>
            <li className="flex items-center gap-2">
              <VideoIcon size={15} /> Video call with the RamSpan team
            </li>
          </ul>
          {reschedule && (
            <p className="mt-4 rounded-[8px] bg-surface-2 px-3 py-2 text-[12.5px] text-muted">
              Moving from <CallWhen start={reschedule.starts_at} end={reschedule.ends_at} />
            </p>
          )}
        </div>
        <div className="space-y-5 px-6 py-5">
          {!reschedule && (
            <>
              <TextArea
                label="What would you like to cover?"
                optional
                name="topic"
                value={topic}
                onChange={setTopic}
                rows={3}
                maxLength={300}
                placeholder="e.g. Our H100 fleet and peak-hour latency"
              />
              {requests.length > 0 && (
                <Field label="About a request" optional>
                  {(a11y) => (
                    <select
                      {...a11y}
                      value={requestId}
                      onChange={(e) => setRequestId(e.target.value)}
                      className={clsx(inputClass, "border-line-strong pr-8")}
                    >
                      <option value="">General conversation</option>
                      {requests.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.title}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              )}
            </>
          )}
          {atLimit && (
            <FormAlert tone="info">
              You have two calls booked, the most at one time.{" "}
              <Link href="/portal/calls" className="link">
                Manage your calls
              </Link>{" "}
              to free one up.
            </FormAlert>
          )}
          {error && <FormAlert>{error}</FormAlert>}
          <button
            type="button"
            data-confirm
            onClick={confirm}
            disabled={pending || atLimit}
            aria-busy={pending || undefined}
            className={btn({ variant: "primary", size: "lg", block: true })}
          >
            {pending && <Spinner />}
            {pending ? "Booking…" : reschedule ? "Move my call" : "Book this time"}
            {!pending && <ArrowRight size={17} />}
          </button>
          <p className="text-center text-[12.5px] leading-snug text-faint">
            You can reschedule or cancel up to one hour before the call.
          </p>
        </div>
      </aside>

      {/* phones: the chosen time and a way to the confirm step, until the summary is on screen */}
      {chosen && !summaryInView && (
        <div
          className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 px-5 py-3 backdrop-blur lg:hidden"
          style={{ boxShadow: "var(--shadow-lift)" }}
        >
          <div className="mx-auto flex max-w-[600px] items-center justify-between gap-3">
            <p className="min-w-0 text-[14px] leading-snug" suppressHydrationWarning>
              <span className="block truncate font-semibold text-text">{dayShort(chosen.starts_at, tz)}</span>
              <span className="num font-mono text-[13px] text-muted">
                {clock(chosen.starts_at, tz)}–{clock(chosen.ends_at, tz)}
              </span>
            </p>
            <button
              type="button"
              onClick={() => summary.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
              className={btn({ variant: "primary" })}
            >
              Continue <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Booked({ booking, moved }: { booking: Booking; moved: boolean }) {
  const tz = useTimeZone();
  return (
    <div
      data-booked
      className="rise mx-auto mt-8 max-w-[640px] overflow-hidden rounded-[20px] border border-line bg-surface text-center"
      style={{ boxShadow: "var(--shadow-lift)" }}
    >
      <div className="relative px-6 pb-8 pt-12 sm:px-10">
        <div
          aria-hidden
          className="glow pointer-events-none absolute left-1/2 top-[-160px] h-[360px] w-[520px] -translate-x-1/2"
        />
        <span className="relative mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-ok text-surface shadow-[0_0_0_8px_var(--ok-quiet)]">
          <CheckIcon size={30} />
        </span>
        <h2 className="font-display relative mt-7 text-[34px] leading-tight text-text sm:text-[40px]" tabIndex={-1}>
          {moved ? "Your call has a new time." : "You're booked."}
        </h2>
        <p className="relative mt-3 text-[17px] text-text" suppressHydrationWarning>
          {dayLong(booking.starts_at, tz)}
        </p>
        <p className="num relative mt-1 font-mono text-[15px] text-muted" suppressHydrationWarning>
          {clock(booking.starts_at, tz)}–{clock(booking.ends_at, tz)} · {zoneCity(tz)} (
          {zoneShort(tz, booking.starts_at)})
        </p>
        {booking.topic && <p className="relative mx-auto mt-4 max-w-md text-[14.5px] text-muted">“{booking.topic}”</p>}
        <div className="relative mt-8 flex flex-wrap justify-center gap-3">
          <AddToCalendar call={booking} size="lg" variant="primary" />
          <Link href="/portal/calls" className={btn({ variant: "secondary", size: "lg" })}>
            View your calls
          </Link>
        </div>
      </div>
      <div className="border-t border-line bg-surface-2/60 px-6 py-4 text-[13.5px] text-muted sm:px-10">
        {booking.meeting_link ? (
          <>
            Join at{" "}
            <a href={booking.meeting_link} className="link break-all" target="_blank" rel="noreferrer">
              {booking.meeting_link}
            </a>
            . The link is also in your calendar file and on your calls page.
          </>
        ) : (
          "The join link appears on your calls page before the call."
        )}
      </div>
    </div>
  );
}

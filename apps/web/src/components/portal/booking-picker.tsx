"use client";

import { bookCallAction } from "@/app/portal/actions";
import { btn } from "@/components/portal/button";
import { Field, FormAlert, inputClass, Spinner, TextArea } from "@/components/portal/form";
import { AddToCalendar, CalendarNote } from "@/components/portal/add-to-calendar";
import { ArrowRight, CalendarIcon, CheckIcon, ClockIcon, GlobeIcon, MailIcon, VideoIcon } from "@/components/portal/icons";
import { CallWhen, clock, dayLong, dayShort, fmt, useTimeZone, zoneCity, zoneShort } from "@/components/portal/time";
import { isChangeable, type Booking, type BookingSettings, type CallEmail, type Slot } from "@/lib/portal-types";
import clsx from "clsx";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { ZonePicker } from "./zone-picker";

const dayKey = (iso: string, tz: string) => fmt(iso, tz, { year: "numeric", month: "2-digit", day: "2-digit" });

/** One place in the time grid: an open slot, or one of the client's own calls at its time. */
type Place = Slot & { mine?: Booking };

export function BookingPicker({
  slots,
  settings,
  requests,
  initialRequest,
  reschedule,
  mine,
  requestTitles,
}: {
  slots: Slot[];
  settings: BookingSettings;
  requests: { id: string; title: string }[];
  initialRequest?: string;
  reschedule?: Booking;
  /** The client's upcoming calls, soonest first: shown above the grid and at their times in it. */
  mine: Booking[];
  /** Every request's title by id, for the calendar entries. */
  requestTitles: Record<string, string>;
}) {
  const detected = useTimeZone();
  const [chosenTz, setTz] = useState<string | null>(null);
  const tz = chosenTz ?? detected;
  const [day, setDay] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [topic, setTopic] = useState("");
  const [requestId, setRequestId] = useState(initialRequest ?? "");
  const [error, setError] = useState<string | null>(null);
  const [booked, setBooked] = useState<Booking | null>(null);
  const [emailed, setEmailed] = useState<CallEmail | null>(null);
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
  // the client's own calls are not open, so the calendar leaves them out; they go back in, marked as theirs
  const places = useMemo(() => {
    const own = new Set(mine.map((b) => Date.parse(b.starts_at)));
    const list: Place[] = [
      ...open.filter((s) => !own.has(Date.parse(s.starts_at))),
      ...mine.map((b) => ({ starts_at: b.starts_at, ends_at: b.ends_at, mine: b })),
    ];
    return list.sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  }, [open, mine]);
  const days = useMemo(() => {
    const map = new Map<string, Place[]>();
    for (const s of places) {
      const k = dayKey(s.starts_at, tz);
      map.set(k, [...(map.get(k) ?? []), s]);
    }
    return [...map.entries()];
  }, [places, tz]);
  const activeDay = day && days.some(([k]) => k === day) ? day : (days[0]?.[0] ?? null);
  const daySlots = days.find(([k]) => k === activeDay)?.[1] ?? [];
  const dayOpen = daySlots.filter((s) => !s.mine).length;
  const chosen = open.find((s) => s.starts_at === slot) ?? null;
  const atLimit = !reschedule && mine.length >= 2;

  const hour = (s: Place) => Number(clock(s.starts_at, tz).slice(0, 2));
  const groups: [string, Place[]][] = [
    ["Morning", daySlots.filter((s) => hour(s) < 12)],
    ["Afternoon", daySlots.filter((s) => hour(s) >= 12 && hour(s) < 17)],
    ["Evening", daySlots.filter((s) => hour(s) >= 17)],
  ];
  const yourCalls = !reschedule && mine.length > 0 && <YourCalls calls={mine} tz={tz} requestTitles={requestTitles} />;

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
        setEmailed(out.email ?? null);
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

  if (booked)
    return (
      <Booked
        booking={booked}
        email={emailed}
        moved={Boolean(reschedule)}
        requestTitle={booked.request_id ? requestTitles[booked.request_id] : null}
      />
    );

  if (!open.length) {
    return (
      <>
        {yourCalls}
        <div className="mt-8 rounded-[var(--radius-card)] border border-dashed border-line-strong bg-surface/60 px-6 py-14 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-surface-2 text-text">
            <CalendarIcon size={22} />
          </span>
          <p className="font-display mt-5 text-[24px] text-text">New times open every day</p>
          <p className="mx-auto mt-2 max-w-md text-[14.5px] leading-relaxed text-muted">
            Every slot in the next {settings.horizon_days} days is booked right now. Check back tomorrow, or add a note
            to one of your requests and the team will suggest a time.
          </p>
          <Link href="/portal" className={btn({ variant: "secondary", className: "mt-7" })}>
            Back to your requests
          </Link>
        </div>
      </>
    );
  }

  return (
    <>
      {yourCalls}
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
            <ZonePicker value={tz} onChange={setTz} detected={detected} align="end" className="w-full sm:w-[250px]" />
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
                const openCount = list.filter((s) => !s.mine).length;
                const hasMine = list.some((s) => s.mine);
                return (
                  <button
                    key={k}
                    type="button"
                    data-day
                    aria-pressed={on}
                    onClick={(e) => {
                      setDay(k);
                      setSlot(null);
                      // on a narrow screen the strip scrolls: keep the chosen day in view
                      e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
                    }}
                    className={clsx(
                      "relative flex w-[78px] shrink-0 flex-col items-center rounded-[12px] border px-2 pb-2.5 pt-2 transition-colors",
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
                    <span className="num font-display text-[24px] leading-tight">
                      {fmt(at, tz, { day: "numeric" })}
                    </span>
                    <span className={clsx("text-[11px]", on ? "text-on-accent/80" : "text-muted")}>
                      {fmt(at, tz, { month: "short" })}
                    </span>
                    <span
                      className={clsx(
                        "num mt-1.5 rounded-full px-1.5 font-mono text-[10.5px] leading-[1.6]",
                        on ? "bg-on-accent/20 text-on-accent" : "bg-surface-2 text-muted",
                      )}
                    >
                      {openCount ? `${openCount} open` : "Your call"}
                    </span>
                    {hasMine && (
                      <span
                        title="Your call is on this day"
                        className={clsx(
                          "absolute right-1.5 top-1.5 h-2 w-2 rounded-full",
                          on ? "bg-on-accent" : "bg-accent",
                        )}
                      >
                        <span className="sr-only">Your call is on this day</span>
                      </span>
                    )}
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
                  {dayOpen ? `${dayOpen} open time${dayOpen === 1 ? "" : "s"}` : "No other open times"} ·{" "}
                  {zoneShort(tz, daySlots[0].starts_at)}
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
                        if (s.mine) return <YourCallChip key={s.starts_at} at={s.starts_at} tz={tz} />;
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
    </>
  );
}

/** "Fri 11 Dec", built from parts: browsers and the server put a comma after the weekday or not. */
const dayParts = (iso: string, tz: string) =>
  `${fmt(iso, tz, { weekday: "short" })} ${fmt(iso, tz, { day: "numeric" })} ${fmt(iso, tz, { month: "short" })}`;

/** The client's booked time in the grid: where their call sits, not something to pick. */
function YourCallChip({ at, tz }: { at: string; tz: string }) {
  return (
    <span
      data-own-call
      title="Your booked call"
      className="num flex h-11 cursor-default flex-col items-center justify-center rounded-[10px] border border-dashed border-accent/70 bg-accent-quiet/60 leading-none text-accent-ink"
    >
      <span className="font-mono text-[13.5px]">{clock(at, tz)}</span>
      <span className="mt-[3px] text-[10.5px] font-semibold uppercase tracking-[0.08em]">Your call</span>
    </span>
  );
}

/** Above the grid: the calls the client already has, so they know their booking is safe while they look. */
function YourCalls({
  calls,
  tz,
  requestTitles,
}: {
  calls: Booking[];
  tz: string;
  requestTitles: Record<string, string>;
}) {
  return (
    <section
      aria-labelledby="your-calls-title"
      data-your-calls
      className="mt-8 rounded-[var(--radius-card)] border border-accent/25 bg-accent-quiet/30 px-5 py-4 sm:px-6"
    >
      <p id="your-calls-title" className="eyebrow">
        {calls.length === 1 ? "Your next call" : "Your upcoming calls"}
      </p>
      <ul className="divide-y divide-accent/15">
        {calls.map((c) => (
          <li key={c.id} className="flex flex-col gap-3 py-3.5 last:pb-1 sm:flex-row sm:items-center sm:gap-5">
            <div className="flex min-w-0 flex-1 items-center gap-3.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface text-accent-ink">
                <CalendarIcon size={18} />
              </span>
              <div className="min-w-0" suppressHydrationWarning>
                <p className="text-[15.5px] font-semibold leading-snug text-text">
                  {dayParts(c.starts_at, tz)},{" "}
                  <span className="num font-mono text-[14.5px]">
                    {clock(c.starts_at, tz)}–{clock(c.ends_at, tz)}
                  </span>{" "}
                  <span className="text-[13px] font-normal text-muted">{zoneShort(tz, c.starts_at)}</span>
                </p>
                <p className="truncate text-[13px] text-muted">
                  {c.topic ?? "Call with the RamSpan team"}
                  {c.host_name ? ` · with ${c.host_name}` : ""}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-[54px] sm:pl-0">
              {c.meeting_link && (
                <a
                  href={c.meeting_link}
                  target="_blank"
                  rel="noreferrer"
                  className={btn({ variant: "primary", size: "sm" })}
                >
                  <VideoIcon size={15} />
                  Join
                </a>
              )}
              <AddToCalendar call={c} requestTitle={c.request_id ? requestTitles[c.request_id] : null} align="end" />
              {isChangeable(c) && (
                <Link href={`/portal/calls/book?reschedule=${c.id}`} className={btn({ variant: "quiet", size: "sm" })}>
                  Reschedule
                </Link>
              )}
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-2 border-t border-accent/15 pt-3 text-[12.5px] leading-snug text-muted">
        {calls.length === 1 ? "It shows as" : "They show as"}{" "}
        <span className="font-medium text-accent-ink">Your call</span> in the times below.{" "}
        {calls.length < 2 ? "Pick another time to book a second call. " : ""}
        <Link href="/portal/calls" className="link whitespace-nowrap">
          Manage your calls
        </Link>
      </p>
    </section>
  );
}

function Booked({
  booking,
  email,
  moved,
  requestTitle,
}: {
  booking: Booking;
  email?: CallEmail | null;
  moved: boolean;
  requestTitle?: string | null;
}) {
  const tz = useTimeZone();
  const sending = email?.status === "sending";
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
        {sending && email && (
          <p
            data-emailed
            className="relative mx-auto mt-6 flex max-w-md items-start justify-center gap-2 text-[14px] leading-snug text-text"
          >
            <MailIcon size={17} className="mt-px shrink-0 text-accent-ink" />
            <span>
              {moved ? "An updated invite is on its way to " : "We're emailing the calendar invite to "}
              <span className="font-medium [overflow-wrap:anywhere]">{email.to}</span>.
            </span>
          </p>
        )}
        {moved && (
          <CalendarNote className={clsx("relative mx-auto max-w-md text-left", sending ? "mt-4" : "mt-6")}>
            {sending
              ? "Added the call yourself? Add it again so it shows the new time. The emailed invite updates on its own."
              : "Already in your calendar? Add the call again so it shows the new time."}
          </CalendarNote>
        )}
        <div className={clsx("relative flex flex-wrap justify-center gap-3", moved || sending ? "mt-5" : "mt-8")}>
          <AddToCalendar call={booking} requestTitle={requestTitle} size="lg" variant="primary" align="center" />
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
            . The link is also in the calendar entry and on your calls page.
          </>
        ) : (
          "The join link appears on your calls page before the call."
        )}
      </div>
    </div>
  );
}

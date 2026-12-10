"use client";

import clsx from "clsx";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { CheckIcon, GlobeIcon } from "./icons";

/** Zones most clients pick, shown first; the browser's own zone leads the list. */
const COMMON = [
  "UTC",
  "America/Los_Angeles",
  "America/Denver",
  "America/Chicago",
  "America/New_York",
  "America/Sao_Paulo",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Stockholm",
  "Europe/Helsinki",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Shanghai",
  "Asia/Tokyo",
  "Asia/Seoul",
  "Australia/Sydney",
];

const noop = () => () => {};

function supported(): string[] {
  try {
    const list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone");
    if (list?.length) return list;
  } catch {
    /* an older engine: the common list is enough */
  }
  return COMMON;
}

/** "GMT+1" for a zone now; "UTC" for UTC itself. */
export function zoneOffsetLabel(tz: string, at = new Date()): string {
  if (tz === "UTC" || tz === "Etc/UTC") return "UTC";
  try {
    const part = new Intl.DateTimeFormat("en-GB", { timeZone: tz, timeZoneName: "shortOffset" })
      .formatToParts(at)
      .find((p) => p.type === "timeZoneName");
    return part?.value === "GMT" ? "GMT+0" : (part?.value ?? "");
  } catch {
    return "";
  }
}

/** Minutes east of UTC now, for sorting by offset. */
function offsetMinutes(label: string): number {
  const m = /([+-])(\d{1,2})(?::(\d{2}))?/.exec(label);
  if (!m) return 0;
  return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

type Option = { z: string; city: string; region: string; offset: string; search: string };

function option(z: string): Option {
  const parts = z.split("/");
  const city = z === "UTC" ? "UTC" : parts[parts.length - 1].replace(/_/g, " ");
  const region = z === "UTC" ? "Coordinated Universal Time" : parts.slice(0, -1).join(" / ").replace(/_/g, " ");
  const offset = zoneOffsetLabel(z);
  const utcAlias = offset.replace("GMT", "UTC");
  return { z, city, region, offset, search: `${z} ${city} ${region} ${offset} ${utcAlias}`.toLowerCase() };
}

/** How a zone reads in the closed control: "Berlin · GMT+1". */
export function zoneDisplay(tz: string): string {
  const o = option(tz);
  return o.z === "UTC" ? "UTC" : `${o.city} · ${o.offset}`;
}

type Section = { title: string; items: Option[] };

/**
 * A time zone combobox: type part of a city, region or offset ("tokyo", "europe", "gmt+2") to filter; arrow keys
 * move, Enter picks, Escape closes. Common zones come first, with the browser's own zone on top.
 */
export function ZonePicker({
  value,
  onChange,
  detected,
  label = "Time zone",
  align = "start",
  className,
}: {
  value: string;
  onChange: (tz: string) => void;
  /** The browser's zone, marked "your time zone". */
  detected?: string;
  label?: string;
  align?: "start" | "end";
  className?: string;
}) {
  const mounted = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const base = useId();
  const listId = `${base}-list`;
  const inputRef = useRef<HTMLInputElement>(null);

  const all = useMemo(() => {
    if (!mounted) return [option(value)];
    const zones = new Set(supported());
    zones.add("UTC");
    zones.add(value);
    if (detected) zones.add(detected);
    return [...zones].map(option);
  }, [mounted, value, detected]);

  const sections: Section[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q) {
      const words = q.split(/\s+/);
      const hits = all.filter((o) => words.every((w) => o.search.includes(w)));
      hits.sort((a, b) => {
        const rank = (o: Option) => (o.city.toLowerCase().startsWith(q) ? 0 : o.z.toLowerCase().startsWith(q) ? 1 : 2);
        return rank(a) - rank(b) || a.city.localeCompare(b.city);
      });
      return [{ title: hits.length ? "Matches" : "", items: hits }];
    }
    const byZone = new Map(all.map((o) => [o.z, o]));
    const firstZones = [...new Set([detected, value, ...COMMON].filter((z): z is string => !!z && byZone.has(z)))];
    const first = firstZones.map((z) => byZone.get(z)!);
    const rest = all
      .filter((o) => !firstZones.includes(o.z))
      .sort((a, b) => offsetMinutes(a.offset) - offsetMinutes(b.offset) || a.z.localeCompare(b.z));
    return [
      { title: "Common", items: first },
      { title: "All time zones", items: rest },
    ];
  }, [all, query, detected, value]);

  const flat = useMemo(() => sections.flatMap((s) => s.items), [sections]);
  const activeIndex = Math.min(active, Math.max(0, flat.length - 1));
  const optionId = (i: number) => `${base}-opt-${i}`;

  useEffect(() => {
    if (!open) return;
    document.getElementById(optionId(activeIndex))?.scrollIntoView({ block: "nearest" });
    // optionId depends only on the stable base id
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeIndex]);

  const openList = () => {
    if (open) return;
    setQuery("");
    const i = flat.findIndex((o) => o.z === value);
    setActive(i >= 0 ? i : 0);
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    setQuery("");
  };
  const pick = (z: string) => {
    onChange(z);
    close();
    inputRef.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return openList();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (Math.min(i, flat.length - 1) + step + flat.length) % Math.max(1, flat.length));
    } else if (e.key === "Home" && open) {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End" && open) {
      e.preventDefault();
      setActive(flat.length - 1);
    } else if (e.key === "Enter") {
      if (open && flat[activeIndex]) {
        e.preventDefault();
        pick(flat[activeIndex].z);
      }
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        close();
      }
    } else if (e.key === "Tab") {
      close();
    }
  };

  let index = -1;
  return (
    <div className={clsx("relative min-w-0", className)}>
      <label htmlFor={`${base}-input`} className="sr-only">
        {label}
      </label>
      <div className="relative">
        <GlobeIcon
          size={15}
          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted"
        />
        <input
          ref={inputRef}
          id={`${base}-input`}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && flat.length ? optionId(activeIndex) : undefined}
          autoComplete="off"
          spellCheck={false}
          value={open ? query : zoneDisplay(value) + (detected === value ? " (your time zone)" : "")}
          placeholder={open ? "Type a city, region or GMT+2" : undefined}
          onFocus={openList}
          onClick={openList}
          onBlur={() => setTimeout(close, 120)}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            if (!open) setOpen(true);
          }}
          onKeyDown={onKeyDown}
          className="h-9 w-full min-w-0 cursor-pointer truncate rounded-[8px] border border-line-strong bg-surface pl-8 pr-7 text-[13px] text-text placeholder:text-faint hover:border-text/35 focus:cursor-text focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent-quiet"
        />
        <svg
          aria-hidden
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </div>
      {open && (
        <div
          className={clsx(
            "absolute top-[calc(100%+6px)] z-40 w-[min(340px,calc(100vw-2rem))] overflow-hidden rounded-[12px] border border-line bg-surface",
            align === "end" ? "right-0" : "left-0",
          )}
          style={{ boxShadow: "var(--shadow-lift, var(--shadow))" }}
        >
          <ul id={listId} role="listbox" aria-label={label} className="max-h-[300px] overflow-y-auto py-1.5">
            {flat.length === 0 && (
              <li className="px-3.5 py-3 text-[13px] text-muted" role="presentation">
                No time zone matches “{query}”. Try a city such as Lisbon or an offset such as GMT+2.
              </li>
            )}
            {sections.map((s) => (
              <li key={s.title || "matches"} role="presentation">
                {s.title && s.items.length > 0 && (
                  <p className="eyebrow px-3.5 pb-1 pt-2.5 text-[10.5px]" role="presentation">
                    {s.title}
                  </p>
                )}
                <ul role="group" aria-label={s.title || "Matches"}>
                  {s.items.map((o) => {
                    index += 1;
                    const i = index;
                    const selected = o.z === value;
                    return (
                      <li
                        key={o.z}
                        id={optionId(i)}
                        role="option"
                        aria-selected={selected}
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => setActive(i)}
                        onClick={() => pick(o.z)}
                        className={clsx(
                          "mx-1.5 flex cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 py-1.5 text-[13px]",
                          i === activeIndex ? "bg-surface-2" : "",
                        )}
                      >
                        <span className="w-4 shrink-0 text-accent-ink">{selected && <CheckIcon size={14} />}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-text">
                            {o.city}
                            {o.z === detected && <span className="ml-1.5 text-[12px] text-muted">your time zone</span>}
                          </span>
                          <span className="block truncate text-[11.5px] text-faint">{o.region}</span>
                        </span>
                        <span className="num shrink-0 font-mono text-[11.5px] text-muted">{o.offset}</span>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

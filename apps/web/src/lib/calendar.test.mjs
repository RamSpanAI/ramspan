// Unit tests for the calendar builders. Run with `npm test` (node --test; Node reads the .ts module directly).
import assert from "node:assert/strict";
import test from "node:test";
import {
  buildIcs,
  clientCallEvent,
  clientIcsPath,
  escapeText,
  foldLine,
  googleCalendarUrl,
  icsFileName,
  outlookCalendarUrl,
  sequenceFrom,
  utcBasic,
  utcExtended,
} from "./calendar.ts";

const octets = (s) => new TextEncoder().encode(s).length;
const unfold = (ics) => ics.replace(/\r\n[ \t]/g, "");
const props = (ics) =>
  unfold(ics)
    .split("\r\n")
    .filter(Boolean)
    .map((l) => {
      const i = l.indexOf(":");
      return [l.slice(0, i), l.slice(i + 1)];
    });
const prop = (ics, name) => props(ics).find(([k]) => k === name)?.[1];
const unescape = (v) => v.replace(/\\([\\;,nN])/g, (_, c) => (c === "n" || c === "N" ? "\n" : c));

const CALL = {
  id: "bk_3f9a1c2d4e5f",
  starts_at: "2026-12-11T08:30:00Z",
  ends_at: "2026-12-11T09:00:00Z",
  topic: "Peak-hour latency, our H100 fleet; and a rollout plan",
  meeting_link: "https://meet.google.com/abc-defg-hij",
  created_at: "2026-12-08T10:00:00.000Z",
  updated_at: "2026-12-08T10:00:00.000Z",
};

test("times: UTC basic and extended forms", () => {
  assert.equal(utcBasic("2026-12-11T08:30:00Z"), "20261211T083000Z");
  assert.equal(utcBasic("2026-12-11T09:30:00+01:00"), "20261211T083000Z");
  assert.equal(utcBasic("2026-12-11T08:30:00.250Z"), "20261211T083000Z");
  assert.equal(utcExtended("2026-12-11T09:30:00+01:00"), "2026-12-11T08:30:00Z");
  assert.throws(() => utcBasic("not a time"));
});

test("sequence grows with every change and starts at zero", () => {
  assert.equal(sequenceFrom(CALL.created_at, CALL.updated_at), 0);
  assert.equal(sequenceFrom("2026-12-08T10:00:00Z", "2026-12-08T10:05:00.900Z"), 300);
  assert.ok(
    sequenceFrom("2026-12-08T10:00:00Z", "2026-12-09T10:00:00Z") >
      sequenceFrom("2026-12-08T10:00:00Z", "2026-12-08T11:00:00Z"),
  );
  assert.equal(sequenceFrom(null, "2026-12-08T10:00:00Z"), 0);
  assert.equal(sequenceFrom("2026-12-08T10:00:00Z", undefined), 0);
  assert.equal(sequenceFrom("2026-12-08T10:00:00Z", "2026-12-07T10:00:00Z"), 0);
});

test("text values escape backslash, semicolon, comma and line breaks", () => {
  assert.equal(escapeText("a,b;c\\d"), "a\\,b\\;c\\\\d");
  assert.equal(escapeText("one\ntwo\r\nthree\rfour"), "one\\ntwo\\nthree\\nfour");
  assert.equal(escapeText("tab\tkept, bell\u0007 gone"), "tab\tkept\\, bell gone");
});

test("folding keeps every line within 75 octets and never splits a character", () => {
  const long = "DESCRIPTION:" + "Zürich 東京 ".repeat(30);
  const folded = foldLine(long);
  for (const line of folded.split("\r\n")) assert.ok(octets(line) <= 75, `${octets(line)}: ${line}`);
  assert.ok(
    folded
      .split("\r\n")
      .slice(1)
      .every((l) => l.startsWith(" ")),
  );
  assert.equal(unfold(folded), long);
  assert.equal(foldLine("SHORT:line"), "SHORT:line");
  const exact = "X".repeat(75);
  assert.equal(foldLine(exact), exact);
  assert.equal(foldLine(exact + "Y"), `${exact}\r\n Y`);
});

test("the .ics file is a valid single-event calendar", () => {
  const now = new Date("2026-12-09T12:00:00Z");
  const ics = buildIcs(clientCallEvent(CALL, "8 × H100 PCIe · Qwen3.8-27B-FP8 · vLLM 0.34.0"), {
    prodId: "-//RamSpan//Client portal//EN",
    now,
  });
  assert.ok(ics.endsWith("\r\n"));
  assert.doesNotMatch(ics.replace(/\r\n/g, ""), /[\r\n]/, "only CRLF line ends");
  for (const line of ics.split("\r\n")) assert.ok(octets(line) <= 75, `${octets(line)}: ${line}`);
  const names = props(ics).map(([k]) => k);
  assert.deepEqual(names.slice(0, 6), ["BEGIN", "VERSION", "PRODID", "CALSCALE", "METHOD", "BEGIN"]);
  assert.deepEqual(names.slice(-2), ["END", "END"]);
  assert.equal(prop(ics, "METHOD"), "PUBLISH");
  assert.equal(prop(ics, "PRODID"), "-//RamSpan//Client portal//EN");
  assert.equal(prop(ics, "UID"), "bk_3f9a1c2d4e5f@ramspan.com");
  assert.equal(prop(ics, "DTSTAMP"), "20261209T120000Z");
  assert.equal(prop(ics, "DTSTART"), "20261211T083000Z");
  assert.equal(prop(ics, "DTEND"), "20261211T090000Z");
  assert.equal(prop(ics, "SEQUENCE"), "0");
  assert.equal(prop(ics, "SUMMARY"), "Call with the RamSpan team");
  assert.equal(prop(ics, "LOCATION"), "https://meet.google.com/abc-defg-hij");
  assert.equal(prop(ics, "URL"), "https://ramspan.com/portal/calls");
  assert.equal(
    unescape(prop(ics, "DESCRIPTION")),
    [
      "Topic: Peak-hour latency, our H100 fleet; and a rollout plan",
      "Request: 8 × H100 PCIe · Qwen3.8-27B-FP8 · vLLM 0.34.0",
      "Join: https://meet.google.com/abc-defg-hij",
      "",
      "Your calls: https://ramspan.com/portal/calls",
    ].join("\n"),
  );
});

test("a moved call carries a higher sequence", () => {
  const moved = {
    ...CALL,
    starts_at: "2026-12-12T10:00:00Z",
    ends_at: "2026-12-12T10:30:00Z",
    updated_at: "2026-12-09T08:00:00.000Z",
  };
  const before = Number(prop(buildIcs(clientCallEvent(CALL), { prodId: "x" }), "SEQUENCE"));
  const after = Number(prop(buildIcs(clientCallEvent(moved), { prodId: "x" }), "SEQUENCE"));
  assert.ok(after > before);
});

test("without a join link the client learns where it appears", () => {
  const event = clientCallEvent({ ...CALL, topic: null, meeting_link: null });
  assert.equal(event.location, null);
  assert.equal(
    event.description,
    "The join link appears in your portal before the call: https://ramspan.com/portal/calls",
  );
  const ics = buildIcs(event, { prodId: "x" });
  assert.equal(prop(ics, "LOCATION"), undefined);
});

test("Google Calendar link opens the call prefilled", () => {
  const event = clientCallEvent(CALL, "Staging cluster");
  const url = new URL(googleCalendarUrl(event));
  assert.equal(url.origin + url.pathname, "https://calendar.google.com/calendar/render");
  assert.equal(url.searchParams.get("action"), "TEMPLATE");
  assert.equal(url.searchParams.get("text"), "Call with the RamSpan team");
  assert.equal(url.searchParams.get("dates"), "20261211T083000Z/20261211T090000Z");
  assert.equal(url.searchParams.get("details"), event.description);
  assert.equal(url.searchParams.get("location"), "https://meet.google.com/abc-defg-hij");
  assert.doesNotMatch(url.search, /\+/);
});

test("Outlook.com link opens the call prefilled", () => {
  const event = { ...clientCallEvent(CALL), title: "RamSpan call · Smith & Co (Ada Lovelace)" };
  const url = new URL(outlookCalendarUrl(event));
  assert.equal(url.origin + url.pathname, "https://outlook.live.com/calendar/0/deeplink/compose");
  assert.equal(url.searchParams.get("path"), "/calendar/action/compose");
  assert.equal(url.searchParams.get("rru"), "addevent");
  assert.equal(url.searchParams.get("startdt"), "2026-12-11T08:30:00Z");
  assert.equal(url.searchParams.get("enddt"), "2026-12-11T09:00:00Z");
  assert.equal(url.searchParams.get("subject"), "RamSpan call · Smith ＆ Co (Ada Lovelace)");
  assert.equal(url.searchParams.get("body"), event.description.replace(/\n/g, "<br>"));
  assert.equal(url.searchParams.get("location"), "https://meet.google.com/abc-defg-hij");
  assert.doesNotMatch(url.search, /\+/);
});

test("file name and download path", () => {
  assert.equal(icsFileName("2026-12-11T23:30:00Z", "Europe/Berlin"), "RamSpan-call-2026-12-12.ics");
  assert.equal(icsFileName("2026-12-11T23:30:00Z", "Not/AZone"), "RamSpan-call-2026-12-11.ics");
  assert.equal(icsFileName("2026-12-11T23:30:00Z"), "RamSpan-call-2026-12-11.ics");
  assert.equal(clientIcsPath("bk_1"), "/portal/calls/bk_1/calendar.ics");
});

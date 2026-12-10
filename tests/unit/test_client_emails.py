"""Client emails: what they say, how they read in the client's time zone, and the calendar invite they carry, which
must update the same calendar entry as the portal's .ics download (same UID, same SEQUENCE)."""

from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta

import pytest
from ramspan_api import client_emails as ce

NOW = datetime(2026, 12, 10, 18, 0, tzinfo=UTC)
PORTAL = "https://ramspan.com/portal"
CALLS = f"{PORTAL}/calls"
ORGANIZER = "team@ramspan.com"


def call(**values) -> ce.Call:
    base = {
        "id": "bk_01test",
        "starts_at": datetime(2026, 12, 17, 14, 0, tzinfo=UTC),
        "ends_at": datetime(2026, 12, 17, 14, 30, tzinfo=UTC),
        "created_at": datetime(2026, 12, 10, 17, 0, tzinfo=UTC),
        "updated_at": datetime(2026, 12, 10, 17, 0, tzinfo=UTC),
        "client_name": "Ada Lovelace",
        "client_email": "ada@example.com",
        "timezone": "Europe/Berlin",
        "topic": "Scheduling for chat traffic",
        "meeting_link": "https://meet.example.com/ramspan-call",
    }
    return ce.Call(**(base | values))


def unfold(ics: str) -> list[str]:
    return ics.replace("\r\n ", "").split("\r\n")


def prop(ics: str, name: str) -> str:
    (line,) = [x for x in unfold(ics) if re.match(rf"^{name}[;:]", x)]
    return line


# ---------------------------------------------------------------------------------------------- the invite


def test_the_sequence_counts_like_the_portal_download():
    # sequenceFrom(created_at, updated_at) in apps/web/src/lib/calendar.ts reads the API's millisecond times
    at = datetime(2026, 12, 10, 17, 0, tzinfo=UTC)
    assert ce.sequence_from(at, at) == 0
    assert ce.sequence_from(at, at + timedelta(minutes=5)) == 300
    # finer digits are dropped before counting, as the API's times drop them: 00.999 → 05:01.001 is 300 s
    assert (
        ce.sequence_from(
            at.replace(microsecond=999_999), at + timedelta(minutes=5, seconds=1, microseconds=1_999)
        )
        == 300
    )
    assert ce.sequence_from(at, at - timedelta(seconds=5)) == 0
    assert ce.sequence_from(None, at) == 0
    assert ce.sequence_from(at, at + timedelta(days=30_000)) == 2_147_483_647


def test_a_booked_call_is_a_request_with_one_uid():
    c = call(updated_at=datetime(2026, 12, 10, 17, 4, 30, tzinfo=UTC))
    ics = ce.call_ics(c, "REQUEST", calls_url=CALLS, organizer=ORGANIZER, now=NOW)
    assert ics.startswith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//RamSpan//Client portal//EN\r\n")
    assert ics.endswith("END:VCALENDAR\r\n")
    assert all(len(x.encode()) <= 75 for x in ics.split("\r\n"))
    assert prop(ics, "METHOD") == "METHOD:REQUEST"
    assert prop(ics, "UID") == "UID:bk_01test@ramspan.com"
    assert prop(ics, "SEQUENCE") == "SEQUENCE:270"
    assert prop(ics, "DTSTART") == "DTSTART:20261217T140000Z"
    assert prop(ics, "DTEND") == "DTEND:20261217T143000Z"
    assert prop(ics, "DTSTAMP") == "DTSTAMP:20261210T180000Z"
    assert prop(ics, "STATUS") == "STATUS:CONFIRMED"
    assert prop(ics, "SUMMARY") == "SUMMARY:Call with the RamSpan team"
    assert prop(ics, "LOCATION") == "LOCATION:https://meet.example.com/ramspan-call"
    assert prop(ics, "URL") == f"URL:{CALLS}"
    assert prop(ics, "ORGANIZER") == "ORGANIZER;CN=RamSpan:mailto:team@ramspan.com"


def test_the_client_is_asked_for_no_reply():
    ics = ce.call_ics(call(), "REQUEST", calls_url=CALLS, organizer=ORGANIZER, now=NOW)
    attendee = prop(ics, "ATTENDEE")
    assert attendee.endswith(":mailto:ada@example.com")
    assert ";PARTSTAT=ACCEPTED;" in attendee and ";RSVP=FALSE:" in attendee and "CN=Ada Lovelace" in attendee


def test_a_cancel_keeps_the_uid_and_says_cancelled():
    c = call(updated_at=datetime(2026, 12, 11, 9, 0, tzinfo=UTC))
    ics = ce.call_ics(c, "CANCEL", calls_url=CALLS, organizer=ORGANIZER, now=NOW)
    assert prop(ics, "METHOD") == "METHOD:CANCEL"
    assert prop(ics, "STATUS") == "STATUS:CANCELLED"
    assert prop(ics, "UID") == "UID:bk_01test@ramspan.com"
    assert int(prop(ics, "SEQUENCE").split(":")[1]) == 16 * 3600
    with pytest.raises(ValueError):
        ce.call_ics(c, "PUBLISH", calls_url=CALLS, organizer=ORGANIZER)


def test_the_notes_read_line_for_line_like_the_portal_download():
    # clientCallEvent in apps/web/src/lib/calendar.ts
    with_link = call(request_title="8× H100 PCIe · Qwen3.8 27B")
    assert ce.call_description(with_link, CALLS) == (
        "Topic: Scheduling for chat traffic\nRequest: 8× H100 PCIe · Qwen3.8 27B\n"
        "Join: https://meet.example.com/ramspan-call\n\nYour calls: https://ramspan.com/portal/calls"
    )
    assert ce.call_description(call(topic=None, meeting_link=None), CALLS) == (
        "The join link appears in your portal before the call: https://ramspan.com/portal/calls"
    )


def test_text_values_and_names_are_escaped_and_folded():
    c = call(
        client_name='Lovelace, Ada; "Countess"',
        topic="Plans, costs; next\nsteps \\ more" + "é" * 80,
        meeting_link="https://meet.example.com/a?x=1,2",
    )
    ics = ce.call_ics(c, "REQUEST", calls_url=CALLS, organizer=ORGANIZER, now=NOW)
    assert all(len(x.encode()) <= 75 for x in ics.split("\r\n"))
    assert 'ATTENDEE;CN="Lovelace, Ada; Countess";' in prop(ics, "ATTENDEE")
    desc = prop(ics, "DESCRIPTION")
    assert desc.startswith("DESCRIPTION:Topic: Plans\\, costs\\; next\\nsteps \\\\ more")
    assert prop(ics, "LOCATION") == "LOCATION:https://meet.example.com/a?x=1\\,2"
    # folding never splits a character
    ics.encode("utf-8").decode("utf-8")


def test_the_attachment_is_a_calendar_invite_named_like_the_download():
    content = ce.call_email(call(), "booked", portal_url=PORTAL, organizer=ORGANIZER, now=NOW)
    (a,) = content.attachments
    assert a.filename == "RamSpan-call-2026-12-17.ics"
    assert a.content_type == "text/calendar; charset=utf-8; method=REQUEST"
    payload = a.payload()
    assert set(payload) == {"filename", "content", "content_type"}
    import base64

    assert base64.b64decode(payload["content"]).decode() == ce.call_ics(
        call(), "REQUEST", calls_url=CALLS, organizer=ORGANIZER, now=NOW
    )
    cancelled = ce.call_email(call(), "cancelled", portal_url=PORTAL, organizer=ORGANIZER, now=NOW)
    assert cancelled.attachments[0].content_type == "text/calendar; charset=utf-8; method=CANCEL"


# ---------------------------------------------------------------------------------------------- call emails


def test_times_read_in_the_clients_own_zone():
    content = ce.call_email(call(), "booked", portal_url=PORTAL, organizer=ORGANIZER, now=NOW)
    assert content.subject == "Your RamSpan call: Thursday 17 December at 15:00 CET"
    assert "When: Thursday 17 December, 15:00–15:30 Berlin time (CET)" in content.text
    ny = ce.call_email(call(timezone="America/New_York"), "booked", portal_url=PORTAL, organizer=ORGANIZER)
    assert "09:00–09:30 New York time (EST)" in ny.text
    utc = ce.call_email(call(timezone=None), "booked", portal_url=PORTAL, organizer=ORGANIZER)
    assert "14:00–14:30 UTC" in utc.text and utc.subject.endswith("at 14:00 UTC")


@pytest.mark.parametrize(
    ("tz", "label"),
    [
        ("Europe/Berlin", "CET"),
        ("Asia/Kolkata", "IST"),
        ("America/Sao_Paulo", "UTC-3"),
        ("Nowhere/Else", "UTC"),
    ],
)
def test_zone_labels(tz, label):
    assert ce.clock_text(datetime(2026, 12, 17, 14, 0, tzinfo=UTC), tz).endswith(label)


def test_every_change_has_its_words_and_the_portal_link():
    before = datetime(2026, 12, 16, 14, 0, tzinfo=UTC)
    seen = {}
    for change in ce.CHANGES:
        c = ce.call_email(
            call(), change, portal_url=PORTAL, organizer=ORGANIZER, previous_start=before, now=NOW
        )
        seen[change] = c
        assert "Hi Ada," in c.text and c.text.endswith("RamSpan\n")
        assert "<img" not in c.html.lower() and "Ada" in c.html
    assert "Reschedule or cancel:\nhttps://ramspan.com/portal/calls" in seen["booked"].text
    assert "Join: https://meet.example.com/ramspan-call" in seen["booked"].text
    assert seen["moved"].subject == "New time for your RamSpan call: Thursday 17 December at 15:00 CET"
    assert "Before: Wednesday 16 December at 15:00 CET" in seen["moved"].text
    assert seen["cancelled"].subject == "Cancelled: your RamSpan call on Thursday 17 December"
    assert "Book a new time:\nhttps://ramspan.com/portal/calls/book" in seen["cancelled"].text
    assert "Join:" not in seen["cancelled"].text
    assert seen["link"].subject == "Join link for your RamSpan call on Thursday 17 December"
    changed = ce.call_email(
        call(), "link", portal_url=PORTAL, organizer=ORGANIZER, link_before="https://old.example"
    )
    assert changed.subject.startswith("New join link for")


def test_the_team_reads_as_the_team():
    c = ce.call_email(
        call(),
        "cancelled",
        portal_url=PORTAL,
        organizer=ORGANIZER,
        by_team=True,
        actor="Sam Super",
        reason="Our host is unwell.",
        reply_name="Sam Super",
    )
    assert (
        "Sam Super from the RamSpan team cancelled your call on Thursday 17 December at 15:00 CET." in c.text
    )
    assert "Note: Our host is unwell." in c.text and "Replies to this email reach Sam Super." in c.text
    booked = ce.call_email(
        call(), "booked", portal_url=PORTAL, organizer=ORGANIZER, by_team=True, actor="Sam"
    )
    assert "Sam from the RamSpan team booked a call with you." in booked.text
    assert "A call is booked for you" in booked.html


def test_without_a_join_link_the_email_says_where_it_will_be():
    c = ce.call_email(call(meeting_link=None), "booked", portal_url=PORTAL, organizer=ORGANIZER)
    assert "Join: the link appears in your portal before the call." in c.text
    cleared = ce.call_email(
        call(meeting_link=None), "link", portal_url=PORTAL, organizer=ORGANIZER, link_before="x"
    )
    assert "Your join link is on its way" in cleared.html


def test_what_people_typed_is_escaped():
    c = ce.call_email(
        call(client_name="<b>Ada</b>", topic="<script>x</script>", meeting_link="javascript:alert(1)"),
        "booked",
        portal_url=PORTAL,
        organizer=ORGANIZER,
    )
    assert "<script>" not in c.html and "&lt;script&gt;" in c.html and "<b>Ada" not in c.html
    assert "javascript:" not in c.html


# ---------------------------------------------------------------------------------------------- links


def test_the_password_reset_email():
    url = "https://ramspan.com/portal/invite/TOKEN123"
    c = ce.password_reset(url=url, name="Ada Lovelace", email="ada@example.com")
    assert c.subject == "Reset your RamSpan password"
    assert url in c.text and c.html.count(url) == 3  # the button, the pasteable link and its text
    assert "for the next 60 minutes" in c.text and "signs you out on your other devices" in c.text
    assert "Your password stays as it is." in c.text
    first = ce.password_reset(url=url, name="Ada", email="ada@example.com", has_password=False)
    assert first.subject == "Choose your RamSpan password" and "Choose a password" in first.html
    assert repr(c) == "Content(subject='Reset your RamSpan password')" and "TOKEN" not in repr(c)


def test_the_team_invite_and_sign_in_link():
    until = datetime(2026, 12, 24, 17, 2, tzinfo=UTC)
    url = "https://ramspan.com/portal/invite/TOKEN"
    inv = ce.portal_invite(
        url=url, name="Grace Hopper", company="Compilers Inc", inviter="Sam Super", expires_at=until, tz="UTC"
    )
    assert inv.subject == "Sam Super invited you to the RamSpan client portal"
    assert (
        "Sam Super from the RamSpan team opened a client portal account for you at Compilers Inc." in inv.text
    )
    assert "The link works once, until Thursday 24 December at 17:02 UTC." in inv.text
    assert "Replies to this email reach Sam Super." in inv.text
    link = ce.sign_in_link(url=url, name="Ada", sender_name="Max", expires_at=until, tz="Europe/Berlin")
    assert link.subject == "Your sign-in link for the RamSpan client portal"
    assert (
        "until Thursday 24 December at 18:02 CET" in link.text
        and "Replies to this email reach Max." in link.text
    )

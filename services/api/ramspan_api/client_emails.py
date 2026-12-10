"""What RamSpan's emails to clients say, and the calendar invite that goes with every call email.

The client API and the team's service both build their client emails here, so a client reads the same words and the
same calendar entry whoever made the change:

- links: a password reset link from the portal's Forgot password page, a portal invite and a sign-in link the team
  made;
- calls: booked, moved, cancelled, and a join link added or changed. Each carries an iCalendar invite (RFC 5545,
  iTIP RFC 5546) with the UID and SEQUENCE the portal's .ics download uses, ``<booking id>@ramspan.com`` and the
  seconds from booking to the last change, so the downloaded file and the emailed invites update one calendar entry.

Each email is a subject, an HTML part and a plain-text part. The HTML is a table layout with inline styles, so it
reads the same in Gmail, Outlook and Apple Mail: a light page, the RamSpan wordmark as text, one button in the brand
colour. There are no images, no tracking pixels and no tracked links. Everything a person typed is escaped. Times
read in the client's own time zone, with its name.

The invite names RamSpan's sender address as ORGANIZER and the client as an ATTENDEE who has already accepted and
is asked for no reply (PARTSTAT=ACCEPTED, RSVP=FALSE): calendars add the call without asking the client to answer
Yes or No. ORGANIZER stays the same address in every email of a call, so each update applies to the same entry.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from html import escape
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from .mail import Attachment

INK = "#17150f"
MUTED = "#57514a"
FAINT = "#6e6659"
PAGE = "#f4f1ea"
CARD = "#ffffff"
PANEL = "#faf8f3"
LINE = "#e4ded2"
ACCENT = "#c2410c"
ACCENT_INK = "#9a3412"
SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
SERIF = "Georgia,'Times New Roman',Times,serif"
IGNORE = "If you weren't expecting this, you can ignore this email."

PRODID = "-//RamSpan//Client portal//EN"
CALL_TITLE = "Call with the RamSpan team"
RESET_MINUTES = 60
CHANGE_UNTIL_TEXT = "You can move or cancel the call until an hour before it starts."

WEEKDAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
MONTHS = (
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
)


@dataclass(frozen=True, repr=False)
class Content:
    subject: str
    html: str
    text: str
    attachments: tuple[Attachment, ...] = field(default=())

    def __repr__(self) -> str:
        return f"Content(subject={self.subject!r})"


# ------------------------------------------------------------------------------------------------ words and times


def one_line(value: str | None) -> str:
    return " ".join((value or "").split())


def first_name(name: str | None) -> str:
    parts = one_line(name).split(" ")
    return parts[0].rstrip(",;:") if parts and parts[0] else ""


def hello(name: str | None) -> str:
    return f"Hi {first_name(name)}," if first_name(name) else "Hi,"


def zone(tz_name: str | None) -> ZoneInfo:
    try:
        return ZoneInfo(tz_name or "UTC")
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("UTC")


def zone_label(local: datetime) -> str:
    """'CET', or 'UTC+5:30' where the zone has no letters for its name."""
    abbr = local.tzname() or ""
    if abbr.isalpha():
        return abbr
    minutes = int((local.utcoffset() or timedelta(0)).total_seconds() // 60)
    hours, rest = divmod(abs(minutes), 60)
    return f"UTC{'+' if minutes >= 0 else '-'}{hours}" + (f":{rest:02d}" if rest else "")


def zone_city(tz_name: str | None) -> str | None:
    """'Europe/Berlin' → 'Berlin'; None for UTC and zones without a place in their name."""
    name = (tz_name or "").strip()
    if "/" not in name or name.startswith("Etc/"):
        return None
    return name.rsplit("/", 1)[1].replace("_", " ")


def day_text(at: datetime, tz_name: str | None) -> str:
    """'Thursday 17 December'."""
    local = at.astimezone(zone(tz_name))
    return f"{WEEKDAYS[local.weekday()]} {local.day} {MONTHS[local.month - 1]}"


def clock_text(at: datetime, tz_name: str | None) -> str:
    """'15:00 CET'."""
    local = at.astimezone(zone(tz_name))
    return f"{local:%H:%M} {zone_label(local)}"


def when(at: datetime, tz_name: str | None) -> str:
    """'Thursday 17 December at 17:02 CET', in the given time zone (UTC when it is unknown)."""
    return f"{day_text(at, tz_name)} at {clock_text(at, tz_name)}"


def span_text(start: datetime, end: datetime, tz_name: str | None) -> str:
    """'15:00–15:30 Berlin time (CET)', or '15:00–15:30 UTC'."""
    tz = zone(tz_name)
    a, b = start.astimezone(tz), end.astimezone(tz)
    city = zone_city(tz_name) if tz_name and zone(tz_name).key == tz_name else None
    label = zone_label(a)
    return f"{a:%H:%M}–{b:%H:%M} " + (f"{city} time ({label})" if city else label)


# ------------------------------------------------------------------------------------------------ the page


def _p(html: str, size: int = 15, color: str = INK, margin: str = "0 0 14px 0", line: int = 24) -> str:
    return (
        f'<p style="margin:{margin};font-family:{SANS};font-size:{size}px;line-height:{line}px;'
        f'color:{color};">{html}</p>'
    )


def _button(label: str, url: str) -> str:
    # border-based: the coloured borders give the button its size in every client, Outlook included
    return (
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 22px 0;">'
        f'<tr><td align="center" bgcolor="{ACCENT}" style="border-radius:10px;background-color:{ACCENT};">'
        f'<a href="{escape(url)}" target="_blank" rel="noopener" style="display:inline-block;'
        f"border-top:13px solid {ACCENT};border-bottom:13px solid {ACCENT};border-left:26px solid {ACCENT};"
        f"border-right:26px solid {ACCENT};border-radius:10px;background-color:{ACCENT};font-family:{SANS};"
        f'font-size:15px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none;">'
        f"{escape(label)}</a></td></tr></table>"
    )


def _link(url: str, label: str | None = None, wrap: str = "word-break:break-all;") -> str:
    return (
        f'<a href="{escape(url)}" target="_blank" rel="noopener" style="color:{ACCENT_INK};'
        f'text-decoration:underline;{wrap}">{escape(label or url)}</a>'
    )


def _details(rows: list[tuple[str, str]]) -> str:
    """The call at a glance: label on the left, value on the right, in a soft panel. Values are HTML."""
    cells = "".join(
        f'<tr><td valign="top" class="rs-k" style="padding:{"0" if i == 0 else "12px"} 14px 0 0;width:64px;'
        f"font-family:{SANS};font-size:12px;line-height:22px;font-weight:600;letter-spacing:0.6px;"
        f'text-transform:uppercase;color:{FAINT};">{escape(k)}</td>'
        f'<td valign="top" style="padding:{"0" if i == 0 else "12px"} 0 0 0;font-family:{SANS};font-size:15px;'
        f'line-height:22px;color:{INK};">{v}</td></tr>'
        for i, (k, v) in enumerate(rows)
    )
    return (
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" '
        f'style="margin:20px 0 4px 0;"><tr><td bgcolor="{PANEL}" class="rs-panel" style="background-color:{PANEL};'
        f'border:1px solid {LINE};border-radius:12px;padding:18px 20px;">'
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">{cells}</table>'
        "</td></tr></table>"
    )


def _page(
    *,
    subject: str,
    preheader: str,
    heading: str,
    body: list[str],
    button: tuple[str, str] | None,
    after: str,
    foot: str,
    fallback_url: str | None = None,
) -> str:
    """One email page. ``after`` and ``foot`` are HTML; ``fallback_url`` adds the paste-this-link line for links that
    sign someone in."""
    fallback = ""
    if fallback_url:
        fallback = (
            '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" '
            f'style="margin:24px 0 0 0;"><tr><td style="border-top:1px solid {LINE};font-size:0;line-height:0;">'
            "&nbsp;</td></tr></table>"
            + _p(
                "Button not working? Paste this link into your browser:",
                size=13,
                color=FAINT,
                line=20,
                margin="16px 0 6px 0",
            )
            + _p(_link(fallback_url), size=13, color=ACCENT_INK, line=20, margin="0")
        )
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>{escape(subject)}</title>
<style>
  body {{ margin:0; padding:0; -webkit-text-size-adjust:100%; }}
  @media screen and (max-width:480px) {{
    .rs-outer {{ padding:20px 10px 28px 10px !important; }}
    .rs-card {{ padding:28px 22px 26px 22px !important; }}
    .rs-h1 {{ font-size:21px !important; line-height:27px !important; }}
    .rs-panel {{ padding:16px 16px !important; }}
    .rs-k {{ width:56px !important; }}
  }}
</style>
</head>
<body style="margin:0;padding:0;background-color:{PAGE};">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:{PAGE};">{escape(preheader)}&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="{PAGE}" style="background-color:{PAGE};">
<tr><td align="center" class="rs-outer" style="padding:36px 16px 40px 16px;">
<!--[if mso]><table role="presentation" width="560" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
<tr><td style="padding:0 6px 18px 6px;font-family:{SERIF};font-size:25px;line-height:30px;letter-spacing:-0.3px;color:{INK};">Ram<span style="font-style:italic;color:{ACCENT};">Span</span></td></tr>
<tr><td class="rs-card" bgcolor="{CARD}" style="background-color:{CARD};border:1px solid {LINE};border-radius:14px;padding:36px 36px 32px 36px;">
<h1 class="rs-h1" style="margin:0 0 18px 0;font-family:{SANS};font-size:23px;line-height:29px;font-weight:600;letter-spacing:-0.2px;color:{INK};">{escape(heading)}</h1>
{"".join(body)}
{_button(*button) if button else '<div style="height:20px;line-height:20px;font-size:0;">&nbsp;</div>'}
{_p(after, size=14, color=MUTED, line=22, margin="0")}
{fallback}
</td></tr>
<tr><td style="padding:18px 10px 0 10px;font-family:{SANS};font-size:13px;line-height:20px;color:{FAINT};">{foot}</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>
"""


def _text(*blocks: str) -> str:
    """The plain-text part: blocks separated by a blank line, signed RamSpan."""
    return "\n\n".join(b for b in blocks if b) + "\n\nRamSpan\n"


def _strong(text: str) -> str:
    return f'<strong style="font-weight:600;">{escape(text)}</strong>'


def _replies(name: str | None) -> str:
    who = one_line(name)
    return f"Replies to this email reach {who}." if who else ""


# ------------------------------------------------------------------------------------------------ links


def password_reset(*, url: str, name: str | None, email: str, has_password: bool = True) -> Content:
    """The link from the Forgot password page: one button to choose a new password, for 60 minutes. An account the
    team opened that has no password yet gets the same link to choose its first one."""
    minutes = f"{RESET_MINUTES} minutes"
    if has_password:
        subject = "Reset your RamSpan password"
        heading = "Choose a new password"
        lead = (
            f"We got a request to reset the password for your RamSpan client portal account, {email}. Choose a new "
            "one with the button below."
        )
        button = "Choose a new password"
        after = f"The link works once, for the next {minutes}. Setting a new password signs you out on your other devices."
        foot = "Didn't ask for this? You can ignore this email. Your password stays as it is."
    else:
        subject = "Choose your RamSpan password"
        heading = "Choose your password"
        lead = (
            f"We got a request for a sign-in link for your RamSpan client portal account, {email}. Choose a password "
            "with the button below, and you're in."
        )
        button = "Choose a password"
        after = f"The link works once, for the next {minutes}."
        foot = f"{IGNORE} Nothing changes until the link is used."
    html = _page(
        subject=subject,
        preheader=f"The link works for {minutes}.",
        heading=heading,
        body=[_p(escape(hello(name))), _p(escape(lead).replace(escape(email), _strong(email)), margin="0")],
        button=(button, url),
        after=escape(after),
        foot=escape(foot),
        fallback_url=url,
    )
    return Content(subject, html, _text(hello(name), lead, f"{button}:\n{url}", after, foot))


def portal_invite(
    *,
    url: str,
    name: str | None,
    company: str | None,
    inviter: str | None,
    expires_at: datetime,
    tz: str | None,
    reply_name: str | None = None,
) -> Content:
    """The team opened a client portal account: who opened it, one button to choose a password, until when."""
    who = one_line(inviter)
    org = one_line(company)
    until = when(expires_at, tz)
    subject = (
        f"{who} invited you to the RamSpan client portal" if who else "Your RamSpan client portal is ready"
    )
    opener = f"{who} from the RamSpan team" if who else "The RamSpan team"
    lead = f"{opener} opened a client portal account for you" + (f" at {org}" if org else "") + "."
    lead2 = "Choose a password to follow your requests, see live results and book calls with the team."
    after = f"The link works once, until {until}."
    foot = f"{IGNORE} {_replies(reply_name or inviter)}".strip()
    html = _page(
        subject=subject,
        preheader=f"Choose a password to get started. The link works until {until}.",
        heading="Welcome to RamSpan",
        body=[
            _p(escape(hello(name))),
            _p(
                (
                    f'<strong style="font-weight:600;">{escape(who)}</strong> from the RamSpan team'
                    if who
                    else opener
                )
                + " opened a client portal account for you"
                + (f" at {escape(org)}" if org else "")
                + ". "
                + escape(lead2),
                margin="0",
            ),
        ],
        button=("Set up your account", url),
        after=escape(after),
        foot=escape(foot),
        fallback_url=url,
    )
    return Content(
        subject, html, _text(hello(name), f"{lead} {lead2}", f"Set up your account:\n{url}", after, foot)
    )


def sign_in_link(
    *, url: str, name: str | None, sender_name: str | None, expires_at: datetime, tz: str | None
) -> Content:
    """A sign-in link the team made for a client who has a password: one button to set a new one, until when."""
    who = one_line(sender_name)
    until = when(expires_at, tz)
    subject = "Your sign-in link for the RamSpan client portal"
    opener = f"{who} from the RamSpan team" if who else "The RamSpan team"
    lead = f"{opener} sent you a link to set a new password for your RamSpan client portal account."
    after = f"The link works once, until {until}. Setting a new password signs you out on your other devices."
    foot = f"{IGNORE} Your password stays as it is. {_replies(who)}".strip()
    html = _page(
        subject=subject,
        preheader=f"Choose a new password. The link works until {until}.",
        heading="Set a new password",
        body=[
            _p(escape(hello(name))),
            _p(
                (
                    f'<strong style="font-weight:600;">{escape(who)}</strong> from the RamSpan team'
                    if who
                    else opener
                )
                + " sent you a link to set a new password for your RamSpan client portal account.",
                margin="0",
            ),
        ],
        button=("Set a new password", url),
        after=escape(after),
        foot=escape(foot),
        fallback_url=url,
    )
    return Content(subject, html, _text(hello(name), lead, f"Set a new password:\n{url}", after, foot))


# ------------------------------------------------------------------------------------------------ calls

CHANGES = ("booked", "moved", "cancelled", "link")


@dataclass(frozen=True)
class Call:
    """A call as its emails need it. ``timezone`` is the client's own; ``request_title`` the request it is about."""

    id: str
    starts_at: datetime
    ends_at: datetime
    created_at: datetime
    updated_at: datetime
    client_name: str
    client_email: str
    timezone: str | None = None
    topic: str | None = None
    meeting_link: str | None = None
    request_title: str | None = None


def _ms(dt: datetime) -> int:
    """Whole milliseconds since 1970, as the API's times carry them (finer digits dropped, not rounded)."""
    return (dt.astimezone(UTC) - datetime(1970, 1, 1, tzinfo=UTC)) // timedelta(milliseconds=1)


def sequence_from(created_at: datetime | None, updated_at: datetime | None) -> int:
    """Seconds from when a call was booked to its last change: 0 for a fresh booking, larger after every change.
    The same number the portal's .ics download writes (``sequenceFrom`` in apps/web/src/lib/calendar.ts), from
    the same millisecond times."""
    if created_at is None or updated_at is None:
        return 0
    return min(2_147_483_647, max(0, (_ms(updated_at) - _ms(created_at)) // 1000))


def call_uid(call_id: str) -> str:
    return f"{call_id}@ramspan.com"


def _utc_basic(dt: datetime) -> str:
    return dt.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")


def ics_text(value: str) -> str:
    """A TEXT value: backslash, semicolon and comma escaped, line breaks as \\n, other control characters dropped."""
    value = value.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,")
    value = re.sub(r"\r\n|\r|\n", "\\\\n", value)
    return re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", "", value)


def _param(value: str) -> str:
    """A parameter value such as CN: quoted when it holds , ; or :, never with a double quote inside."""
    clean = re.sub(r'[\x00-\x1f\x7f"]', "", one_line(value))
    return f'"{clean}"' if re.search(r"[,;:]", clean) else clean


def fold(line: str) -> str:
    """Folds a content line at 75 octets: each further line starts with one space. Never splits a character."""
    parts: list[str] = []
    current, octets = "", 0
    for ch in line:
        size = len(ch.encode("utf-8"))
        limit = 75 if not parts else 74
        if octets + size > limit:
            parts.append(current)
            current, octets = "", 0
        current += ch
        octets += size
    parts.append(current)
    return "\r\n ".join(parts)


def call_description(call: Call, calls_url: str) -> str:
    """The calendar entry's notes, line for line as the portal's download writes them."""
    lines: list[str] = []
    if one_line(call.topic):
        lines.append(f"Topic: {call.topic.strip()}")
    if one_line(call.request_title):
        lines.append(f"Request: {call.request_title.strip()}")
    if call.meeting_link:
        lines += [f"Join: {call.meeting_link}", "", f"Your calls: {calls_url}"]
    else:
        lines.append(f"The join link appears in your portal before the call: {calls_url}")
    return "\n".join(lines)


def call_ics(call: Call, method: str, *, calls_url: str, organizer: str, now: datetime | None = None) -> str:
    """The calendar invite: METHOD:REQUEST for a booked or changed call, METHOD:CANCEL for a cancelled one."""
    if method not in ("REQUEST", "CANCEL"):
        raise ValueError(method)
    stamp = _utc_basic(now or datetime.now(UTC))
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        f"PRODID:{PRODID}",
        "CALSCALE:GREGORIAN",
        f"METHOD:{method}",
        "BEGIN:VEVENT",
        f"UID:{call_uid(call.id)}",
        f"DTSTAMP:{stamp}",
        f"DTSTART:{_utc_basic(call.starts_at)}",
        f"DTEND:{_utc_basic(call.ends_at)}",
        f"SEQUENCE:{sequence_from(call.created_at, call.updated_at)}",
        f"SUMMARY:{ics_text(CALL_TITLE)}",
        f"DESCRIPTION:{ics_text(call_description(call, calls_url))}",
        *([f"LOCATION:{ics_text(call.meeting_link)}"] if call.meeting_link else []),
        f"URL:{calls_url}",
        f"ORGANIZER;CN=RamSpan:mailto:{organizer}",
        f"ATTENDEE;CN={_param(call.client_name) or 'Client'};CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;"
        f"PARTSTAT=ACCEPTED;RSVP=FALSE:mailto:{call.client_email}",
        f"STATUS:{'CANCELLED' if method == 'CANCEL' else 'CONFIRMED'}",
        "TRANSP:OPAQUE",
        "END:VEVENT",
        "END:VCALENDAR",
    ]
    return "\r\n".join(fold(x) for x in lines) + "\r\n"


def ics_file_name(call: Call) -> str:
    """'RamSpan-call-2026-12-17.ics', the portal download's name, dated in the client's time zone."""
    return f"RamSpan-call-{call.starts_at.astimezone(zone(call.timezone)):%Y-%m-%d}.ics"


def invite_attachment(
    call: Call, method: str, *, calls_url: str, organizer: str, now: datetime | None = None
):
    ics = call_ics(call, method, calls_url=calls_url, organizer=organizer, now=now)
    return Attachment(
        filename=ics_file_name(call),
        content=ics.encode("utf-8"),
        content_type=f"text/calendar; charset=utf-8; method={method}",
    )


def _safe_link(url: str | None) -> str | None:
    return url if url and re.match(r"^https?://", url, re.IGNORECASE) else None


def call_email(
    call: Call,
    change: str,
    *,
    portal_url: str,
    organizer: str,
    by_team: bool = False,
    actor: str | None = None,
    previous_start: datetime | None = None,
    reason: str | None = None,
    link_before: str | None = None,
    reply_name: str | None = None,
    now: datetime | None = None,
) -> Content:
    """The email for a change to a call, with its calendar invite attached.

    ``change`` is booked, moved, cancelled or link (a join link added or changed). ``by_team`` says the team made the
    change, and ``actor`` names who, when it should show. ``portal_url`` is the portal's root,
    e.g. https://ramspan.com/portal."""
    if change not in CHANGES:
        raise ValueError(change)
    portal = portal_url.rstrip("/")
    calls_url = f"{portal}/calls"
    tz = call.timezone
    day = day_text(call.starts_at, tz)
    at = when(call.starts_at, tz)
    team = f"{one_line(actor)} from the RamSpan team" if by_team and one_line(actor) else "The RamSpan team"
    join = _safe_link(call.meeting_link)
    method = "CANCEL" if change == "cancelled" else "REQUEST"
    attached = "The calendar invite is attached"

    if change == "booked":
        subject = f"Your RamSpan call: {at}"
        heading = "A call is booked for you" if by_team else "Your call is booked"
        lead = (
            f"{team} booked a call with you."
            if by_team
            else "Thanks for booking a call with the RamSpan team."
        ) + f" Here are the details. {attached}."
        preheader = f"{at}. {attached}."
    elif change == "moved":
        subject = f"New time for your RamSpan call: {at}"
        heading = "Your call has a new time"
        lead = (
            f"{team} moved your call." if by_team else "Your call with the RamSpan team has a new time."
        ) + f" {attached} and updates the entry in your calendar."
        preheader = f"Now {at}."
    elif change == "cancelled":
        subject = f"Cancelled: your RamSpan call on {day}"
        heading = "Your call is cancelled"
        lead = (
            f"{team} cancelled your call on {at}."
            if by_team
            else f"You cancelled your call with the RamSpan team on {at}."
        ) + " The attached update takes it out of your calendar."
        preheader = "Book a new time whenever it suits you."
    else:
        added = not link_before
        subject = f"{'Join link' if added else 'New join link'} for your RamSpan call on {day}"
        heading = "Your join link is ready" if added and join else "Your call has a new join link"
        if join:
            lead = (
                f"{team} {'added the join link' if added else 'changed the join link'} for your call."
                + f" {attached} and updates the entry in your calendar."
            )
        else:
            heading = "Your join link is on its way"
            lead = (
                f"{team} took the earlier join link off your call and will share a new one before it starts. "
                "Your portal shows it as soon as it's set."
            )
        preheader = f"{at}."

    when_html = f"{escape(day)}<br>{escape(span_text(call.starts_at, call.ends_at, tz))}"
    if change == "cancelled":
        when_html = f'<span style="color:{MUTED};">{when_html}</span>'
    rows: list[tuple[str, str]] = [("When", when_html)]
    text_rows = [f"When: {day}, {span_text(call.starts_at, call.ends_at, tz)}"]
    if change == "moved" and previous_start is not None:
        before = when(previous_start, tz)
        rows.append(
            ("Before", f'<span style="color:{FAINT};text-decoration:line-through;">{escape(before)}</span>')
        )
        text_rows.append(f"Before: {before}")
    if one_line(call.topic):
        rows.append(("Topic", escape(one_line(call.topic))))
        text_rows.append(f"Topic: {one_line(call.topic)}")
    if change != "cancelled":
        if join:
            # long join links break at their slashes and hyphens first, not mid-word
            rows.append(("Join", _link(join, wrap="overflow-wrap:anywhere;word-break:break-word;")))
            text_rows.append(f"Join: {join}")
        else:
            rows.append(
                (
                    "Join",
                    f'<span style="color:{MUTED};">The join link appears in your portal before the call.</span>',
                )
            )
            text_rows.append("Join: the link appears in your portal before the call.")
    elif by_team and one_line(reason):
        rows.append(("Note", escape(one_line(reason))))
        text_rows.append(f"Note: {one_line(reason)}")

    if change == "cancelled":
        button = ("Book a new time", f"{calls_url}/book")
        after = "Pick any open time in your portal, and the invite reaches you the same way."
    else:
        button = ("Reschedule or cancel", calls_url)
        after = CHANGE_UNTIL_TEXT
    foot_bits = [
        "If the call changes, the next email updates the same calendar entry."
        if change != "cancelled"
        else "If your calendar still shows the call, open the attached update to remove it.",
        _replies(reply_name),
    ]
    foot = " ".join(b for b in foot_bits if b)

    html = _page(
        subject=subject,
        preheader=preheader,
        heading=heading,
        body=[_p(escape(hello(call.client_name))), _p(escape(lead), margin="0"), _details(rows)],
        button=button,
        after=escape(after),
        foot=escape(foot),
    )
    text = _text(
        hello(call.client_name),
        lead,
        "\n".join(text_rows),
        f"{button[0]}:\n{button[1]}",
        after,
        foot,
    )
    attachment = invite_attachment(call, method, calls_url=calls_url, organizer=organizer, now=now)
    return Content(subject, html, text, (attachment,))

"""Client emails through the client door: a password reset link from the Forgot password page and a calendar invite
for every call a client books, moves or cancels. Resend is a stand-in (httpx MockTransport); nothing leaves this
machine.

The answer to a password request is the same for every address; the link goes out after the answer, works once for
60 minutes and is stored as a hash. A failed send, a spent budget or email being off leaves a help request for the
team, as before email."""

from __future__ import annotations

import base64
import json
import logging
import re
from datetime import datetime, timedelta

import httpx
import pytest
from ramspan_api.mail import Mailer
from ramspan_api.services import client_mail
from ramspan_api.store.db import now, tx
from ramspan_api.store.schema import bookings, client_auth_attempts, client_help_requests, client_invites
from sqlalchemy import select, update

from .client_helpers import account_id, err, invitation, session, set_account, sign_up

pytestmark = pytest.mark.db

KEY = "re_test_EMAIL_key_0123456789abcdef"


class StandInResend:
    def __init__(self) -> None:
        self.emails: list[dict] = []
        self.status = 200
        self.body: dict | None = None
        self.error: Exception | None = None
        self.calls = 0

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.calls += 1
        if self.error:
            raise self.error
        if self.status < 300:
            self.emails.append({**json.loads(request.content), "headers": dict(request.headers)})
        return httpx.Response(self.status, json=self.body or {"id": f"em_{len(self.emails)}"})

    def fail(self, status: int, name: str) -> None:
        self.status, self.body = status, {"statusCode": status, "name": name, "message": "refused"}


@pytest.fixture
def resend(portal_ctx, monkeypatch):
    """Email on for this test: every message goes to the stand-in."""
    stand_in = StandInResend()
    monkeypatch.setattr(portal_ctx, "mailer", Mailer(KEY, transport=httpx.MockTransport(stand_in.handler)))
    monkeypatch.setattr(client_mail, "RETRY_AFTER_S", 0)
    return stand_in


def help_for(portal, email, ip="203.0.113.40"):
    return portal.post("/v1/client/password-help", json={"email": email}, headers={"x-ramspan-client-ip": ip})


def help_rows(ctx):
    with tx(ctx.engine) as conn:
        return conn.execute(select(client_help_requests).order_by(client_help_requests.c.created_at)).all()


def link_rows(ctx):
    with tx(ctx.engine) as conn:
        return conn.execute(select(client_invites).order_by(client_invites.c.created_at)).all()


def token_in(email: dict) -> str:
    return re.search(r"/portal/invite/([A-Za-z0-9_-]+)", email["text"]).group(1)


def ics_of(email: dict) -> str:
    (a,) = email["attachments"]
    return base64.b64decode(a["content"]).decode()


def prop(ics: str, name: str) -> str:
    unfolded = ics.replace("\r\n ", "").split("\r\n")
    (line,) = [x for x in unfolded if re.match(rf"^{name}[;:]", x)]
    return line.split(":", 1)[1] if name not in ("ATTENDEE", "ORGANIZER") else line


def portal_sequence(created_at: str, updated_at: str) -> int:
    """sequenceFrom in apps/web/src/lib/calendar.ts, from the API's own strings."""
    c = datetime.fromisoformat(created_at.replace("Z", "+00:00"))
    u = datetime.fromisoformat(updated_at.replace("Z", "+00:00"))
    return max(0, int((u - c).total_seconds() * 1000) // 1000)


# ---------------------------------------------------------------------------------------------- forgot password


def test_the_portal_knows_whether_email_is_on(portal, resend, portal_ctx, monkeypatch):
    assert portal.get("/v1/client/options").json()["email"] == {"on": True}
    monkeypatch.setattr(portal_ctx, "mailer", Mailer.off())
    assert portal.get("/v1/client/options").json()["email"] == {"on": False}


def test_a_reset_link_arrives_by_email_and_the_answer_is_the_same_for_every_address(
    portal, portal_ctx, resend
):
    sign_up(portal)
    known = help_for(portal, " ADA@example.com ")
    unknown = help_for(portal, "nobody@example.com")
    assert known.status_code == unknown.status_code == 200
    assert known.json() == unknown.json() == {"ok": True, "delivery": "email"}
    assert set(known.headers) == set(unknown.headers)

    (mail,) = resend.emails
    assert mail["to"] == ["ada@example.com"] and mail["from"] == "RamSpan <team@ramspan.com>"
    assert mail["subject"] == "Reset your RamSpan password" and "reply_to" not in mail
    assert mail["headers"]["idempotency-key"].startswith("client-reset/")
    token = token_in(mail)
    assert token not in mail["headers"]["idempotency-key"]
    assert f"/portal/invite/{token}" in mail["html"] and "60 minutes" in mail["text"]

    # the account's link is stored as a hash, for 60 minutes; the unknown address waits for the team
    (link,) = link_rows(portal_ctx)
    assert (
        link.token_hash != token and len(link.token_hash) == 64 and link.created_by == "Forgot password page"
    )
    assert timedelta(minutes=59) < link.expires_at - link.created_at <= timedelta(minutes=60)
    assert [(r.email, r.account_id) for r in help_rows(portal_ctx)] == [("nobody@example.com", None)]


def test_the_link_sets_a_new_password_once_and_signs_out_everywhere(portal, portal_ctx, resend):
    first, _ = sign_up(portal)
    assert help_for(portal, "ada@example.com").json()["delivery"] == "email"
    token = token_in(resend.emails[0])
    info = portal.get(f"/v1/client/invites/{token}").json()
    assert info["email"] == "ada@example.com" and info["has_password"] is True
    r = portal.post(f"/v1/client/invites/{token}/accept", json={"password": "a fresh and longer phrase"})
    assert r.status_code == 200, r.text
    err(portal.get("/v1/client/me", headers=first), 401, "signed_out")
    assert portal.get("/v1/client/me", headers=session(r.json()["session"]["token"])).status_code == 200
    again = portal.post(f"/v1/client/invites/{token}/accept", json={"password": "yet another long phrase"})
    err(again, 410, "invite_invalid")


def test_the_link_stops_after_an_hour(portal, portal_ctx, resend):
    sign_up(portal)
    help_for(portal, "ada@example.com")
    token = token_in(resend.emails[0])
    with tx(portal_ctx.engine) as conn:
        conn.execute(update(client_invites).values(expires_at=now() - timedelta(seconds=1)))
    err(portal.get(f"/v1/client/invites/{token}"), 410, "invite_invalid")


def test_an_account_the_team_opened_chooses_its_first_password(portal, portal_ctx, resend):
    invitation(portal_ctx)
    assert help_for(portal, "grace@example.com").json() == {"ok": True, "delivery": "email"}
    (mail,) = resend.emails
    assert mail["subject"] == "Choose your RamSpan password"
    assert portal.get(f"/v1/client/invites/{token_in(mail)}").json()["has_password"] is False


def test_an_account_on_hold_gets_no_email_and_the_team_sees_the_request(portal, portal_ctx, resend):
    sign_up(portal)
    set_account(portal_ctx, "ada@example.com", disabled_at=now())
    assert help_for(portal, "ada@example.com").json() == {"ok": True, "delivery": "email"}
    assert resend.emails == [] and link_rows(portal_ctx) == []
    assert [r.account_id for r in help_rows(portal_ctx)] == [account_id(portal_ctx, "ada@example.com")]


@pytest.mark.parametrize(
    ("status", "name"),
    [(429, "daily_quota_exceeded"), (500, "internal_server_error"), (422, "validation_error")],
)
def test_a_reset_email_that_does_not_go_out_becomes_a_help_request(portal, portal_ctx, resend, status, name):
    sign_up(portal)
    resend.fail(status, name)
    assert help_for(portal, "ada@example.com").json() == {"ok": True, "delivery": "email"}
    (row,) = help_rows(portal_ctx)
    assert row.account_id == account_id(portal_ctx, "ada@example.com") and row.handled_at is None
    # a busy or unavailable service is tried once more; a refusal is not
    assert resend.calls == (2 if status == 500 else 1)


def test_a_network_error_also_falls_back_to_the_team(portal, portal_ctx, resend):
    sign_up(portal)
    resend.error = httpx.ConnectError("no route")
    help_for(portal, "ada@example.com")
    assert len(help_rows(portal_ctx)) == 1 and resend.calls == 2


def test_a_new_password_answers_the_waiting_help_request(portal, portal_ctx, resend):
    sign_up(portal)
    resend.fail(500, "internal_server_error")
    help_for(portal, "ada@example.com")
    resend.status, resend.body = 200, None
    help_for(portal, "ada@example.com", ip="203.0.113.41")
    token = token_in(resend.emails[0])
    r = portal.post(f"/v1/client/invites/{token}/accept", json={"password": "a fresh and longer phrase"})
    assert r.status_code == 200
    (row,) = help_rows(portal_ctx)
    assert row.handled_at is not None and row.handled_by == "Client, back in with a link"


def _earlier_requests(ctx, email: str, count: int, hours: float = 3) -> None:
    """Password requests made earlier today, past the hourly limit's window."""
    at = now() - timedelta(hours=hours)
    with tx(ctx.engine) as conn:
        for _ in range(count):
            conn.execute(
                client_auth_attempts.insert().values(kind="help", key=f"email:{email}", ok=True, at=at)
            )


def test_five_reset_emails_a_day_per_address_then_the_team(portal, portal_ctx, resend):
    sign_up(portal)
    _earlier_requests(portal_ctx, "ada@example.com", 4)
    _earlier_requests(portal_ctx, "nobody@example.com", 4)
    assert help_for(portal, "ada@example.com").json()["delivery"] == "email"
    assert help_for(portal, "nobody@example.com").json()["delivery"] == "email"
    assert len(resend.emails) == 1
    # the sixth of the day: the same answer for both addresses, and the team gets them
    assert help_for(portal, "ada@example.com", ip="203.0.113.41").json() == {"ok": True, "delivery": "team"}
    assert help_for(portal, "nobody@example.com", ip="203.0.113.41").json() == {
        "ok": True,
        "delivery": "team",
    }
    assert len(resend.emails) == 1
    assert {r.email for r in help_rows(portal_ctx)} == {"ada@example.com", "nobody@example.com"}


def test_thirty_reset_emails_a_day_in_all_then_the_team(portal, portal_ctx, resend):
    sign_up(portal)
    for i in range(30):
        _earlier_requests(portal_ctx, f"someone{i}@example.com", 1)
    assert help_for(portal, "ada@example.com").json() == {"ok": True, "delivery": "team"}
    assert resend.emails == [] and len(help_rows(portal_ctx)) == 1


def test_the_hourly_limit_still_answers_before_any_email(portal, resend):
    for i in range(3):
        assert help_for(portal, "ada@example.com", ip=f"203.0.113.{50 + i}").status_code == 200
    err(help_for(portal, "ada@example.com", ip="203.0.113.60"), 429, "too_many_attempts")


def test_with_email_off_a_request_waits_for_the_team_as_before(portal, portal_ctx):
    sign_up(portal)
    assert help_for(portal, "ada@example.com").json() == {"ok": True, "delivery": "team"}
    assert link_rows(portal_ctx) == [] and len(help_rows(portal_ctx)) == 1


def test_the_key_and_the_link_stay_out_of_logs(portal, portal_ctx, resend, caplog):
    caplog.set_level(logging.DEBUG)
    sign_up(portal)
    help_for(portal, "ada@example.com")
    resend.fail(500, "internal_server_error")
    help_for(portal, "ada@example.com", ip="203.0.113.41")
    token = token_in(resend.emails[0])
    assert token not in caplog.text and KEY not in caplog.text and "ada@example.com" not in caplog.text
    assert "email sent (password_reset)" in caplog.text
    assert "password reset email did not go out (unavailable)" in caplog.text
    assert KEY not in repr(portal_ctx) and KEY not in repr(portal_ctx.mailer)


# ---------------------------------------------------------------------------------------------- calls


def open_starts(portal) -> list[str]:
    return [s["starts_at"] for s in portal.get("/v1/client/booking").json()["slots"]]


def book(portal, headers, starts_at, **fields):
    body = {"starts_at": starts_at, "client_timezone": "Europe/Berlin"} | fields
    r = portal.post("/v1/client/bookings", json=body, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()


def test_a_booked_call_emails_its_invite(portal, portal_ctx, resend):
    ada, _ = sign_up(portal)
    out = book(portal, ada, open_starts(portal)[5], topic="Latency targets")
    assert out["email"] == {"status": "sending", "to": "ada@example.com"}
    b = out["booking"]
    (mail,) = resend.emails
    assert mail["to"] == ["ada@example.com"] and mail["subject"].startswith("Your RamSpan call: ")
    assert (
        "Topic: Latency targets" in mail["text"] and "https://meet.example.com/ramspan-call" in mail["text"]
    )
    assert "Reschedule or cancel:\nhttp://localhost:3787/portal/calls" in mail["text"]
    (a,) = mail["attachments"]
    assert a["content_type"] == "text/calendar; charset=utf-8; method=REQUEST" and a["filename"].endswith(
        ".ics"
    )
    ics = ics_of(mail)
    assert prop(ics, "METHOD") == "REQUEST"
    assert prop(ics, "UID") == f"{b['id']}@ramspan.com"
    assert int(prop(ics, "SEQUENCE")) == portal_sequence(b["created_at"], b["updated_at"]) == 0
    assert "RSVP=FALSE" in prop(ics, "ATTENDEE") and "mailto:ada@example.com" in prop(ics, "ATTENDEE")
    assert prop(ics, "ORGANIZER") == "ORGANIZER;CN=RamSpan:mailto:team@ramspan.com"


def test_a_moved_call_updates_the_same_entry(portal, portal_ctx, resend):
    ada, _ = sign_up(portal)
    starts = open_starts(portal)
    b = book(portal, ada, starts[2])["booking"]
    with tx(portal_ctx.engine) as conn:  # booked a while ago
        conn.execute(update(bookings).values(created_at=bookings.c.created_at - timedelta(minutes=7)))
    r = portal.post(f"/v1/client/bookings/{b['id']}/reschedule", json={"starts_at": starts[6]}, headers=ada)
    assert r.status_code == 200, r.text
    moved = r.json()
    assert moved["moved_from"] == starts[2] and moved["email"]["status"] == "sending"
    mail = resend.emails[-1]
    assert mail["subject"].startswith("New time for your RamSpan call: ") and "Before: " in mail["text"]
    ics = ics_of(mail)
    assert prop(ics, "UID") == f"{b['id']}@ramspan.com" and prop(ics, "METHOD") == "REQUEST"
    booking = portal.get("/v1/client/bookings", headers=ada).json()["bookings"][0]
    assert int(prop(ics, "SEQUENCE")) == portal_sequence(booking["created_at"], booking["updated_at"]) >= 420
    assert prop(ics, "DTSTART") == starts[6].replace("-", "").replace(":", "")
    # the same time again changes nothing and sends nothing
    same = portal.post(
        f"/v1/client/bookings/{b['id']}/reschedule", json={"starts_at": starts[6]}, headers=ada
    )
    assert same.json()["email"]["status"] == "unchanged" and "moved_from" not in same.json()
    assert len(resend.emails) == 2


def test_a_cancelled_call_sends_a_cancel(portal, resend):
    ada, _ = sign_up(portal)
    b = book(portal, ada, open_starts(portal)[3])["booking"]
    r = portal.post(f"/v1/client/bookings/{b['id']}/cancel", json={"reason": "Clash"}, headers=ada)
    assert r.status_code == 200 and r.json()["email"] == {"status": "sending", "to": "ada@example.com"}
    mail = resend.emails[-1]
    assert mail["subject"].startswith("Cancelled: your RamSpan call on ")
    assert "Book a new time:\nhttp://localhost:3787/portal/calls/book" in mail["text"]
    assert mail["attachments"][0]["content_type"] == "text/calendar; charset=utf-8; method=CANCEL"
    ics = ics_of(mail)
    assert prop(ics, "METHOD") == "CANCEL" and prop(ics, "STATUS") == "CANCELLED"
    assert prop(ics, "UID") == f"{b['id']}@ramspan.com"


def test_call_emails_keep_to_a_daily_budget(portal, portal_ctx, resend):
    ada, _ = sign_up(portal)
    aid = account_id(portal_ctx, "ada@example.com")
    with tx(portal_ctx.engine) as conn:
        for _ in range(client_mail.CALLS_PER_CLIENT):
            conn.execute(
                client_auth_attempts.insert().values(kind="call_email", key=f"account:{aid}", ok=True)
            )
    out = book(portal, ada, open_starts(portal)[1])
    assert out["email"] == {"status": "held", "to": "ada@example.com"} and resend.emails == []
    grace, _ = sign_up(portal, email="grace@example.com", ip="203.0.113.8")
    with tx(portal_ctx.engine) as conn:
        for _ in range(client_mail.CALLS_IN_ALL):
            conn.execute(client_auth_attempts.insert().values(kind="call_email", key="all", ok=True))
    assert book(portal, grace, open_starts(portal)[2])["email"]["status"] == "held"


def test_a_failed_call_email_leaves_the_call_as_it_is(portal, resend):
    ada, _ = sign_up(portal)
    resend.fail(500, "internal_server_error")
    out = book(portal, ada, open_starts(portal)[1])
    assert out["booking"]["status"] == "booked" and resend.calls == 2
    assert portal.get("/v1/client/bookings", headers=ada).json()["bookings"][0]["id"] == out["booking"]["id"]


def test_with_email_off_calls_say_so(portal):
    ada, _ = sign_up(portal)
    out = book(portal, ada, open_starts(portal)[1])
    assert out["email"] == {"status": "off", "to": "ada@example.com"}


def test_the_call_email_reads_in_the_clients_zone(portal, portal_ctx, resend):
    ada, _ = sign_up(portal)
    slot = open_starts(portal)[4]
    book(portal, ada, slot, client_timezone="Asia/Tokyo")
    start = datetime.fromisoformat(slot.replace("Z", "+00:00"))
    local = start + timedelta(hours=9)
    assert f"{local:%H:%M}–" in resend.emails[0]["text"] and "Tokyo time (JST)" in resend.emails[0]["text"]

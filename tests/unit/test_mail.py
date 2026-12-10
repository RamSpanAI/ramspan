"""The Resend sender: what it posts, attachments as base64 with their content type, how refusals read, and the key
and link tokens kept out of logs. Resend is a stand-in (httpx MockTransport); nothing leaves this machine."""

from __future__ import annotations

import base64
import json
import logging

import httpx
import pytest
from ramspan_api import config
from ramspan_api.mail import (
    RESEND_URL,
    Attachment,
    EmailConfigError,
    Mailer,
    Message,
    address_of,
    check_address,
    classify,
    read_key_file,
)

KEY = "re_test_SECRET_key_0123456789"
TOKEN = "TOKEN-in-the-link-abcdef0123456789"
SENDER = "RamSpan <team@ramspan.com>"


def message(**extra) -> Message:
    url = f"https://ramspan.com/portal/invite/{TOKEN}"
    return Message(
        kind="password_reset",
        to="ada@example.com",
        subject="Reset your RamSpan password",
        html=f'<a href="{url}">Choose a new password</a>',
        text=f"Choose a new password: {url}",
        **extra,
    )


class StandIn:
    def __init__(self, status: int = 200, body: dict | None = None, error: Exception | None = None) -> None:
        self.status, self.body, self.error = status, body, error
        self.requests: list[httpx.Request] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if self.error:
            raise self.error
        return httpx.Response(self.status, json=self.body if self.body is not None else {"id": "em_123"})


def mailer(resend: StandIn) -> Mailer:
    return Mailer(KEY, SENDER, transport=httpx.MockTransport(resend.handler))


def test_it_posts_one_message_to_resend():
    resend = StandIn()
    sent = mailer(resend).send(message(reply_to="hello@ramspan.com"), "client-reset/abc")
    assert sent.ok and sent.id == "em_123" and sent.reason is None
    (req,) = resend.requests
    assert req.method == "POST" and str(req.url) == RESEND_URL
    assert req.headers["authorization"] == f"Bearer {KEY}"
    assert req.headers["idempotency-key"] == "client-reset/abc"
    assert req.headers["user-agent"] == "ramspan-api"
    body = json.loads(req.content)
    assert body == {
        "from": SENDER,
        "to": ["ada@example.com"],
        "subject": "Reset your RamSpan password",
        "html": message().html,
        "text": message().text,
        "reply_to": "hello@ramspan.com",
    }


def test_attachments_go_as_base64_with_their_content_type():
    resend = StandIn()
    ics = "BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nSUMMARY:Café\r\nEND:VCALENDAR\r\n"
    invite = Attachment(
        "RamSpan-call-2026-12-17.ics", ics.encode(), "text/calendar; charset=utf-8; method=REQUEST"
    )
    assert mailer(resend).send(message(attachments=(invite,)), "k").ok
    body = json.loads(resend.requests[0].content)
    (a,) = body["attachments"]
    assert a == {
        "filename": "RamSpan-call-2026-12-17.ics",
        "content": base64.b64encode(ics.encode()).decode(),
        "content_type": "text/calendar; charset=utf-8; method=REQUEST",
    }
    assert "reply_to" not in body
    assert "BEGIN" not in repr(invite) and "Café" not in repr(message(attachments=(invite,)))


@pytest.mark.parametrize(
    ("status", "name", "reason"),
    [
        (429, "daily_quota_exceeded", "limit"),
        (429, "monthly_quota_exceeded", "limit"),
        (429, "rate_limit_exceeded", "busy"),
        (422, "validation_error", "refused"),
        (422, "invalid_from_address", "setup"),
        (401, "missing_api_key", "setup"),
        (403, "invalid_api_key", "setup"),
        (409, "concurrent_idempotent_requests", "unavailable"),
        (500, "internal_server_error", "unavailable"),
        (503, None, "unavailable"),
    ],
)
def test_refusals_have_a_reason(status, name, reason):
    resend = StandIn(status, {"statusCode": status, "name": name, "message": "x"} if name else {})
    sent = mailer(resend).send(message(), "k")
    assert not sent.ok and sent.reason == reason
    assert classify(status, name) == reason


@pytest.mark.parametrize(
    "error", [httpx.ConnectError("no route"), httpx.ReadTimeout("slow"), RuntimeError("odd")]
)
def test_network_errors_and_surprises_never_raise(error):
    sent = mailer(StandIn(error=error)).send(message(), "k")
    assert not sent.ok and sent.reason == "unavailable"


def test_off_without_a_key():
    assert not Mailer.off().on and not Mailer("").on
    assert Mailer.off().send(message(), "k") == Mailer.off().send(message(), "k")
    assert not Mailer.off().send(message(), "k").ok
    assert Mailer(KEY).on and Mailer(KEY).address == "team@ramspan.com"
    assert Mailer(KEY)._http.timeout.read == 8.0


def test_the_key_and_the_link_stay_out_of_logs_and_reprs(caplog):
    caplog.set_level(logging.DEBUG)
    for resend in (
        StandIn(),
        StandIn(429, {"name": "daily_quota_exceeded", "message": f"echo {TOKEN} {KEY}"}),
        StandIn(422, {"name": f"weird {KEY}", "message": TOKEN}),
        StandIn(error=httpx.ConnectError(f"failed {KEY} {TOKEN}")),
    ):
        mailer(resend).send(message(), f"client-reset/{TOKEN[:4]}")
    text = caplog.text
    assert "email sent (password_reset)" in text and "email not sent (password_reset): status 429" in text
    assert KEY not in text and TOKEN not in text and "ada@example.com" not in text
    assert KEY not in repr(mailer(StandIn())) and TOKEN not in repr(message())


def test_the_key_file(tmp_path):
    f = tmp_path / "resend.key"
    f.write_text(f"{KEY}\n")
    assert read_key_file(f) == KEY
    for bad in ("", "two words", "a\nb"):
        f.write_text(bad)
        with pytest.raises(EmailConfigError) as e:
            read_key_file(f)
        assert bad.strip() == "" or bad not in str(e.value)
    with pytest.raises(EmailConfigError, match="unreadable"):
        read_key_file(tmp_path / "missing.key")


def test_addresses():
    assert address_of("RamSpan <team@ramspan.com>") == "team@ramspan.com"
    assert check_address("hello@ramspan.com", "X") == "hello@ramspan.com"
    for bad in ("RamSpan <hello@ramspan.com>", "hello", "a@b", "a b@c.com"):
        with pytest.raises(EmailConfigError, match="plain address"):
            check_address(bad, "RAMSPAN_EMAIL_REPLY_TO")


def test_settings_turn_email_on_only_with_a_key_file(monkeypatch, tmp_path):
    for name in ("RAMSPAN_EMAIL_KEY_FILE", "RAMSPAN_EMAIL_FROM", "RAMSPAN_EMAIL_REPLY_TO"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("RAMSPAN_ENV", "test")
    s = config.load_settings()
    assert (
        s.email_key_file is None and s.email_from == "RamSpan <team@ramspan.com>" and s.email_reply_to is None
    )
    monkeypatch.setenv("RAMSPAN_EMAIL_KEY_FILE", str(tmp_path / "resend.key"))
    monkeypatch.setenv("RAMSPAN_EMAIL_REPLY_TO", "hello@ramspan.com")
    s = config.load_settings()
    assert s.email_key_file == tmp_path / "resend.key" and s.email_reply_to == "hello@ramspan.com"
    monkeypatch.setenv("RAMSPAN_EMAIL_REPLY_TO", "RamSpan <hello@ramspan.com>")
    with pytest.raises(config.ConfigError, match="RAMSPAN_EMAIL_REPLY_TO"):
        config.load_settings()


def test_a_key_file_that_is_set_but_missing_stops_the_start(monkeypatch, tmp_path):
    from ramspan_api.main import build_mailer

    monkeypatch.setenv("RAMSPAN_ENV", "test")
    monkeypatch.delenv("RAMSPAN_EMAIL_REPLY_TO", raising=False)
    monkeypatch.setenv("RAMSPAN_EMAIL_KEY_FILE", str(tmp_path / "missing.key"))
    with pytest.raises(config.ConfigError, match="RAMSPAN_EMAIL_KEY_FILE") as e:
        build_mailer(config.load_settings())
    assert KEY not in str(e.value)
    (tmp_path / "resend.key").write_text(KEY)
    monkeypatch.setenv("RAMSPAN_EMAIL_KEY_FILE", str(tmp_path / "resend.key"))
    assert build_mailer(config.load_settings()).on
    monkeypatch.delenv("RAMSPAN_EMAIL_KEY_FILE")
    assert not build_mailer(config.load_settings()).on

"""Sending email through Resend, for the client portal and the team's own service.

``Mailer.send`` posts one message to ``https://api.resend.com/emails`` and never raises. It answers with a ``Sent``
whose ``reason`` says why a message did not go out:

- 2xx: sent.
- 429: ``limit`` when Resend's daily or monthly quota is reached, else ``busy`` (many emails at once).
- 401, 403, 404, 405 and an unverified sender: ``setup``, the server's email setup needs a look.
- other 4xx: ``refused``, the email service turned the message down, usually the address.
- 5xx, 409, timeouts and network errors: ``unavailable`` for the moment.

Each message carries an Idempotency-Key, so a request repeated within a day is delivered once. Attachments travel
as base64 with their own content type (a calendar invite is ``text/calendar; method=REQUEST``). Message bodies hold
link tokens and the API key is a secret, so neither reaches a log line: logs carry the kind of email, the status
code and Resend's error name only. httpx's own request log is kept to warnings.
"""

from __future__ import annotations

import base64
import logging
import re
from dataclasses import dataclass, field
from email.utils import parseaddr
from pathlib import Path

import httpx

log = logging.getLogger("ramspan.email")
for _name in ("httpx", "httpcore"):
    logging.getLogger(_name).setLevel(logging.WARNING)

RESEND_URL = "https://api.resend.com/emails"
TIMEOUT_S = 8.0
DEFAULT_SENDER = "RamSpan <team@ramspan.com>"
QUOTA_NAMES = {"daily_quota_exceeded", "monthly_quota_exceeded"}
SETUP_NAMES = {"invalid_api_key", "missing_api_key", "restricted_api_key", "invalid_from_address"}
NAME_RE = re.compile(r"^[a-z_]{1,60}$")
REASONS = ("limit", "busy", "refused", "setup", "unavailable")


class EmailConfigError(RuntimeError):
    """A setting the email sender needs is wrong. The message names the setting, never a secret."""


@dataclass(frozen=True, repr=False)
class Attachment:
    filename: str
    content: bytes
    content_type: str

    def __repr__(self) -> str:
        return f"Attachment(filename={self.filename!r}, content_type={self.content_type!r})"

    def payload(self) -> dict:
        return {
            "filename": self.filename,
            "content": base64.b64encode(self.content).decode("ascii"),
            "content_type": self.content_type,
        }


@dataclass(frozen=True, repr=False)
class Message:
    """One email. ``kind`` names it in logs; the bodies hold links, so they stay out of ``repr``."""

    kind: str
    to: str
    subject: str
    html: str
    text: str
    reply_to: str | None = None
    attachments: tuple[Attachment, ...] = field(default=())

    def __repr__(self) -> str:
        return f"Message(kind={self.kind!r})"


@dataclass(frozen=True)
class Sent:
    ok: bool
    # when not ok: limit, busy, refused, setup or unavailable
    reason: str | None = None
    # Resend's id for the email, when it was accepted
    id: str | None = None


def classify(status: int, name: str | None) -> str:
    """The reason for a refused request, from its status and Resend's error name."""
    if status == 429:
        return "limit" if name in QUOTA_NAMES else "busy"
    if status in (401, 403, 404, 405) or name in SETUP_NAMES:
        return "setup"
    if status == 409 or status >= 500:
        return "unavailable"
    return "refused"


def _error_name(response: httpx.Response) -> str | None:
    try:
        name = response.json().get("name")
    except (ValueError, AttributeError):
        return None
    return name if isinstance(name, str) and NAME_RE.match(name) else None


def _email_id(response: httpx.Response) -> str | None:
    try:
        value = response.json().get("id")
    except (ValueError, AttributeError):
        return None
    return str(value)[:80] if value else None


def address_of(sender: str) -> str:
    """'RamSpan <team@ramspan.com>' → 'team@ramspan.com'."""
    return parseaddr(sender)[1] or sender.strip()


def read_key_file(path: str | Path, setting: str = "RAMSPAN_EMAIL_KEY_FILE") -> str:
    """The Resend API key from a root-only file: one line. Errors name the file, never its contents."""
    try:
        key = Path(path).read_text().strip()
    except OSError as e:
        raise EmailConfigError(f"{setting}: {path} is unreadable ({e.__class__.__name__})") from e
    if not key or any(c.isspace() for c in key):
        raise EmailConfigError(f"{setting}: the file holds the Resend API key on one line")
    return key


def check_sender(value: str, setting: str = "RAMSPAN_EMAIL_FROM") -> str:
    if "@" not in value or "\n" in value or "\r" in value or len(value) > 200:
        raise EmailConfigError(f"{setting} takes a sender like: RamSpan <team@ramspan.com>")
    return value


def check_address(value: str, setting: str) -> str:
    """A plain address such as team@ramspan.com: no name, no angle brackets, so env files need no quoting."""
    if not re.fullmatch(r"[^@\s<>\"',;]+@[^@\s<>\"',;]+\.[^@\s<>\"',;]+", value) or len(value) > 254:
        raise EmailConfigError(f"{setting} takes a plain address like team@ramspan.com")
    return value


class Mailer:
    """Sends email when a Resend key is set; without one it is off and sends nothing."""

    user_agent = "ramspan-api"

    def __init__(
        self, key: str | None, sender: str = DEFAULT_SENDER, transport: httpx.BaseTransport | None = None
    ):
        self._key = key or None
        self.sender = sender
        self._http = httpx.Client(timeout=TIMEOUT_S, transport=transport) if self._key else None

    @classmethod
    def off(cls) -> Mailer:
        return cls(None)

    @property
    def on(self) -> bool:
        return self._http is not None

    @property
    def address(self) -> str:
        """The sender's own address, for calendar invites' ORGANIZER."""
        return address_of(self.sender)

    def __repr__(self) -> str:
        return f"{type(self).__name__}(on={self.on}, sender={self.sender!r})"

    def deliver(self, message: Message, idempotency_key: str) -> Sent:
        if self._http is None:
            return Sent(False, "setup")
        payload: dict = {
            "from": self.sender,
            "to": [message.to],
            "subject": message.subject,
            "html": message.html,
            "text": message.text,
        }
        if message.reply_to:
            payload["reply_to"] = message.reply_to
        if message.attachments:
            payload["attachments"] = [a.payload() for a in message.attachments]
        headers = {
            "Authorization": f"Bearer {self._key}",
            "Idempotency-Key": idempotency_key[:256],
            "User-Agent": self.user_agent,
        }
        try:
            response = self._http.post(RESEND_URL, json=payload, headers=headers)
        except Exception as e:  # a failed email never breaks the change it follows
            log.warning("email not sent (%s): %s", message.kind, e.__class__.__name__)
            return Sent(False, "unavailable")
        if response.status_code < 300:
            email_id = _email_id(response)
            log.info("email sent (%s) id=%s", message.kind, email_id or "-")
            return Sent(True, id=email_id)
        name = _error_name(response)
        reason = classify(response.status_code, name)
        log.warning(
            "email not sent (%s): status %s %s, reason=%s",
            message.kind,
            response.status_code,
            name or "-",
            reason,
        )
        return Sent(False, reason)

    def send(self, message: Message, idempotency_key: str) -> Sent:
        return self.deliver(message, idempotency_key)

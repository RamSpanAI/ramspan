"""Client emails the client API sends: a password reset link from the Forgot password page, and a calendar invite
whenever a client books, moves or cancels a call.

Emails go out after the change has committed, from a background task that runs once the answer has left, so a
slow or failed send never delays or undoes the change, and a reset request takes the same time whether or not an
account uses the address. A send that meets a busy or unavailable email service is tried once more a moment later.

Resend's free plan allows 100 emails a day, shared with the team's own service, so the client API keeps to its
own daily budget and leaves the rest to the team:

- password reset links: at most 5 a day for one address and 30 a day in all, counted from every request made
  while email is on, whatever the address, so the answer never tells which addresses have accounts;
- call invites: at most 10 a day for one client and 30 a day in all.

Past a budget, or when a send fails, a forgotten password becomes a help request for the team, as it was before
email, and a call stays in the portal with its Add to calendar menu.
"""

from __future__ import annotations

import hashlib
import logging
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from fastapi import BackgroundTasks
from sqlalchemy import Connection, func, select

from .. import client_emails
from ..mail import Message, Sent
from ..store.db import new_id, now, tx
from ..store.schema import (
    bookings,
    client_accounts,
    client_auth_attempts,
    client_help_requests,
    profile_requests,
)
from .context import AppContext

log = logging.getLogger("ramspan.email")

DAY = timedelta(hours=24)
RESET_PER_ADDRESS = 5
RESET_IN_ALL = 30
CALLS_PER_CLIENT = 10
CALLS_IN_ALL = 30
CALL_KIND = "call_email"
RETRY_REASONS = ("busy", "unavailable")
RETRY_AFTER_S = 1.5


def _count(
    conn: Connection, kind: str, at: datetime, key: str | None = None, prefix: str | None = None
) -> int:
    q = select(func.count()).where(client_auth_attempts.c.kind == kind, client_auth_attempts.c.at > at - DAY)
    if key is not None:
        q = q.where(client_auth_attempts.c.key == key)
    if prefix is not None:
        q = q.where(client_auth_attempts.c.key.startswith(prefix, autoescape=True))
    return conn.execute(q).scalar() or 0


def portal_url(ctx: AppContext) -> str:
    return f"{ctx.settings.public_origin.rstrip('/')}/portal"


def deliver(ctx: AppContext, message: Message, key: str) -> Sent:
    """Send once more after a moment when the email service is busy or unavailable; never raises."""
    sent = ctx.mailer.send(message, key)
    if not sent.ok and sent.reason in RETRY_REASONS:
        time.sleep(RETRY_AFTER_S)
        sent = ctx.mailer.send(message, key)
    return sent


# ---------------------------------------------------------------------------------------------- password reset


@dataclass(frozen=True, repr=False)
class ResetLink:
    """A reset link waiting to be emailed. The token is the link's secret: it stays out of reprs and logs."""

    account_id: str
    email: str
    name: str
    has_password: bool
    token: str = field(repr=False)

    def __repr__(self) -> str:
        return f"ResetLink(account_id={self.account_id!r})"


def reset_by_email(ctx: AppContext, conn: Connection, email_key: str, at: datetime) -> bool:
    """Whether a password request goes out as an email. Counted from the password requests themselves, which are
    recorded for every address, so the answer is the same for addresses with and without an account."""
    if not ctx.mailer.on:
        return False
    mine = _count(conn, "help", at, key=f"email:{email_key}")
    everyone = _count(conn, "help", at, prefix="email:")
    return mine <= RESET_PER_ADDRESS and everyone <= RESET_IN_ALL


def ask_the_team(conn: Connection, email: str, account_id: str | None, at: datetime) -> bool:
    """A help request the team answers by hand, unless one is already waiting for the address."""
    waiting = conn.execute(
        select(client_help_requests.c.id)
        .where(
            func.lower(client_help_requests.c.email) == email.strip().lower(),
            client_help_requests.c.kind == "password",
            client_help_requests.c.handled_at.is_(None),
        )
        .limit(1)
    ).first()
    if waiting is not None:
        return False
    conn.execute(
        client_help_requests.insert().values(
            id=new_id("hlp"), email=email, account_id=account_id, kind="password", created_at=at
        )
    )
    return True


def send_reset(ctx: AppContext, link: ResetLink) -> None:
    """Email the reset link; if it does not go out, the team gets the request instead."""
    url = f"{portal_url(ctx)}/invite/{link.token}"
    content = client_emails.password_reset(
        url=url, name=link.name, email=link.email, has_password=link.has_password
    )
    digest = hashlib.sha256(link.token.encode()).hexdigest()[:32]
    sent = deliver(
        ctx,
        Message(
            "password_reset",
            link.email,
            content.subject,
            content.html,
            content.text,
            reply_to=ctx.settings.email_reply_to,
        ),
        f"client-reset/{digest}",
    )
    if sent.ok:
        return
    log.warning("password reset email did not go out (%s); the team gets the request", sent.reason)
    try:
        with tx(ctx.engine) as conn:
            ask_the_team(conn, link.email, link.account_id, now())
    except Exception as e:  # the link still works; nothing more to undo
        log.warning("could not record the password request for the team: %s", e.__class__.__name__)


# ---------------------------------------------------------------------------------------------- calls


def _client_zone(conn: Connection, account_id: str, booking_zone: str | None) -> str | None:
    """The call's own time zone, else the one the client last booked in."""
    if booking_zone:
        return booking_zone
    return conn.execute(
        select(bookings.c.client_timezone)
        .where(bookings.c.account_id == account_id, bookings.c.client_timezone.is_not(None))
        .order_by(bookings.c.created_at.desc())
        .limit(1)
    ).scalar()


def load_call(conn: Connection, booking_id: str) -> client_emails.Call | None:
    """A call as its emails need it, read fresh after the change committed."""
    from .clients import request_title

    row = conn.execute(
        select(
            bookings,
            client_accounts.c.name.label("client_name"),
            client_accounts.c.email.label("client_email"),
            client_accounts.c.deleted_at.label("client_deleted_at"),
            profile_requests.c.setup.label("request_setup"),
        )
        .select_from(
            bookings.join(client_accounts, client_accounts.c.id == bookings.c.account_id).outerjoin(
                profile_requests, profile_requests.c.id == bookings.c.request_id
            )
        )
        .where(bookings.c.id == booking_id)
    ).first()
    if row is None or row.client_deleted_at is not None:
        return None
    return client_emails.Call(
        id=row.id,
        starts_at=row.starts_at,
        ends_at=row.ends_at,
        created_at=row.created_at,
        updated_at=row.updated_at,
        client_name=row.client_name,
        client_email=row.client_email,
        timezone=_client_zone(conn, row.account_id, row.client_timezone),
        topic=row.topic,
        meeting_link=row.meeting_link,
        request_title=request_title(row.request_setup) if row.request_setup else None,
    )


def call_key(call: client_emails.Call, change: str) -> str:
    """One key per change of a call, so a repeated request is delivered once."""
    stamp = int(call.updated_at.timestamp() * 1000)
    return f"client-call/{call.id}/{change}/{stamp}"


def send_call(ctx: AppContext, booking_id: str, change: str, previous_start: datetime | None = None) -> None:
    try:
        with tx(ctx.engine) as conn:
            call = load_call(conn, booking_id)
    except Exception as e:
        log.warning("call email (%s) skipped: %s", change, e.__class__.__name__)
        return
    if call is None:
        return
    content = client_emails.call_email(
        call,
        change,
        portal_url=portal_url(ctx),
        organizer=ctx.mailer.address,
        previous_start=previous_start,
    )
    deliver(
        ctx,
        Message(
            f"call_{change}",
            call.client_email,
            content.subject,
            content.html,
            content.text,
            reply_to=ctx.settings.email_reply_to,
            attachments=content.attachments,
        ),
        call_key(call, change),
    )


def call_changed(
    ctx: AppContext,
    background: BackgroundTasks | None,
    account_id: str,
    to: str,
    booking_id: str,
    change: str,
    previous_start: datetime | None = None,
) -> dict:
    """Email the client the call's invite (or its cancellation) once the answer has left. Returns the ``email``
    result: ``sending`` with the address, ``off`` when the server has no email, ``held`` past today's budget."""
    if not ctx.mailer.on or background is None:
        return {"status": "off", "to": to}
    at = now()
    with tx(ctx.engine) as conn:
        mine = _count(conn, CALL_KIND, at, key=f"account:{account_id}")
        everyone = _count(conn, CALL_KIND, at, key="all")
        if mine >= CALLS_PER_CLIENT or everyone >= CALLS_IN_ALL:
            log.info("call email (%s) held: today's budget is spent", change)
            return {"status": "held", "to": to}
        for key in (f"account:{account_id}", "all"):
            conn.execute(client_auth_attempts.insert().values(kind=CALL_KIND, key=key, ok=True, at=at))
        conn.execute(
            client_auth_attempts.delete().where(
                client_auth_attempts.c.kind == CALL_KIND, client_auth_attempts.c.at < at - 2 * DAY
            )
        )
    background.add_task(send_call, ctx, booking_id, change, previous_start)
    return {"status": "sending", "to": to}

"""Client accounts: companies that serve models on their own GPUs.

A client signs up with an email address and a password on ramspan.com, or accepts an invitation link, and the
site's servers then call this API with the client's session token. Passwords are stored as scrypt hashes and
session tokens as SHA-256 hashes. Sign-in and sign-up attempts are counted per email address and per network
address, so a burst of guesses waits a few minutes.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import math
import re
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Annotated

from pydantic import BaseModel, StringConstraints, field_validator
from sqlalchemy import Connection, delete, func, select, update
from sqlalchemy.exc import IntegrityError

from ..store.db import new_id, now, tx
from ..store.schema import client_accounts, client_auth_attempts, client_invites, client_sessions
from .context import AppContext, ServiceError

SCRYPT_N, SCRYPT_R, SCRYPT_P, SCRYPT_DKLEN = 2**14, 8, 1, 32
PASSWORD_MIN, PASSWORD_MAX = 10, 200
SESSION_TTL = timedelta(days=30)
SEEN_EVERY = timedelta(minutes=1)
ATTEMPTS_KEPT = timedelta(days=2)


@dataclass(frozen=True)
class Limit:
    scope: str  # "email" or "ip"
    count: int
    window: timedelta


# Sign-in counts failures; sign-up counts every attempt that reached the email check; an invitation link
# counts unknown or spent links.
LIMITS = {
    "signin": (Limit("email", 5, timedelta(minutes=15)), Limit("ip", 30, timedelta(minutes=15))),
    "signup": (Limit("ip", 5, timedelta(hours=1)),),
    "invite": (Limit("ip", 30, timedelta(minutes=15)),),
}
LIMIT_WORDS = {
    "signin": "sign-in attempts",
    "signup": "sign-ups from this network",
    "invite": "link attempts",
}

_EMAIL = re.compile(r"^[^@\s]{1,64}@[^@\s.]+(\.[^@\s.]+)+$")


def _text(max_length: int, min_length: int = 0):
    return Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=min_length, max_length=max_length)
    ]


Email = _text(254, 3)
Password = Annotated[str, StringConstraints(max_length=4096)]  # the 10-200 rule answers weak_password


class _EmailIn(BaseModel):
    @field_validator("email", check_fields=False)
    @classmethod
    def _valid_email(cls, v: str) -> str:
        if not _EMAIL.match(v):
            raise ValueError("enter a valid email address")
        return v


class SignupIn(_EmailIn):
    name: _text(120, 1)
    email: Email
    company: _text(160, 1)
    job_title: _text(120) | None = None
    password: Password


class SigninIn(BaseModel):
    email: _text(254, 1)
    password: Password


class ProfileIn(BaseModel):
    name: _text(120, 1) | None = None
    company: _text(160, 1) | None = None
    job_title: _text(120) | None = None
    phone: _text(40) | None = None


class PasswordChangeIn(BaseModel):
    current_password: Password
    new_password: Password


class InviteAcceptIn(BaseModel):
    password: Password


@dataclass(frozen=True)
class Client:
    """The signed-in client of one request."""

    account: object  # the client_accounts row
    token_hash: str

    @property
    def id(self) -> str:
        return self.account.id


# --- formats -------------------------------------------------------------------------------------------------


def iso(dt: datetime | None) -> str | None:
    """UTC ISO 8601 with a Z: whole seconds for slot boundaries, milliseconds for recorded times."""
    if dt is None:
        return None
    spec = "seconds" if dt.microsecond == 0 else "milliseconds"
    return dt.astimezone(UTC).isoformat(timespec=spec).replace("+00:00", "Z")


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def email_key(email: str) -> str:
    return email.strip().lower()


def account_view(a) -> dict:
    return {
        "id": a.id,
        "email": a.email,
        "name": a.name,
        "company": a.company,
        "job_title": a.job_title,
        "phone": a.phone,
        "confirmed": a.confirmed_at is not None,
        "created_at": iso(a.created_at),
    }


# --- passwords -----------------------------------------------------------------------------------------------


def _b64(b: bytes) -> str:
    return base64.b64encode(b).decode()


def hash_password(password: str) -> str:
    """scrypt$N$r$p$salt$hash, salt and hash in base64."""
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(password.encode(), salt=salt, n=SCRYPT_N, r=SCRYPT_R, p=SCRYPT_P, dklen=SCRYPT_DKLEN)
    return f"scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}${_b64(salt)}${_b64(dk)}"


def verify_password(password: str, stored: str | None) -> bool:
    """Constant-time check against a stored hash; an account without a password matches no password."""
    try:
        scheme, n, r, p, salt, want = (stored or "").split("$")
        n_i, r_i, p_i = int(n), int(r), int(p)
        if scheme != "scrypt" or not (2 <= n_i <= 2**20 and 1 <= r_i <= 32 and 1 <= p_i <= 16):
            raise ValueError(scheme)
        expected = base64.b64decode(want, validate=True)
        got = hashlib.scrypt(
            password.encode(),
            salt=base64.b64decode(salt, validate=True),
            n=n_i,
            r=r_i,
            p=p_i,
            dklen=len(expected),
            maxmem=256 * r_i * n_i + 2**20,
        )
    except (ValueError, TypeError):
        _spend_like_a_check(password)
        return False
    return hmac.compare_digest(got, expected)


_FILLER = hash_password(secrets.token_urlsafe(16))


def _spend_like_a_check(password: str) -> None:
    """An unknown email takes as long as a wrong password, so timing says nothing about which accounts exist."""
    salt = base64.b64decode(_FILLER.split("$")[4])
    hashlib.scrypt(password.encode(), salt=salt, n=SCRYPT_N, r=SCRYPT_R, p=SCRYPT_P, dklen=SCRYPT_DKLEN)


def password_problem(password: str, email: str) -> str | None:
    """What to change about a new password, or None when it is good."""
    if not PASSWORD_MIN <= len(password) <= PASSWORD_MAX:
        return f"Use {PASSWORD_MIN} to {PASSWORD_MAX} characters."
    if password.strip().lower() == email_key(email):
        return "Choose a password that differs from your email address."
    return None


def check_password(password: str, email: str) -> None:
    problem = password_problem(password, email)
    if problem:
        raise ServiceError("weak_password", problem, 422)


# --- attempts ------------------------------------------------------------------------------------------------


def _keys(kind: str, email: str | None, ip: str) -> dict[str, str]:
    keys = {"ip": f"ip:{ip}"}
    if email is not None:
        keys["email"] = f"email:{email_key(email)}"
    return {scope: keys[scope] for scope in (lim.scope for lim in LIMITS[kind]) if scope in keys}


def retry_after(times: list[datetime], limit: Limit, at: datetime) -> timedelta | None:
    """How long until fewer than ``limit.count`` counted attempts remain in the window, or None when the
    caller may go ahead now."""
    recent = sorted(t for t in times if t > at - limit.window)
    if len(recent) < limit.count:
        return None
    return recent[len(recent) - limit.count] + limit.window - at


def enforce_limits(conn: Connection, kind: str, keys: dict[str, str], at: datetime) -> None:
    for lim in LIMITS[kind]:
        key = keys.get(lim.scope)
        if key is None:
            continue
        q = select(client_auth_attempts.c.at).where(
            client_auth_attempts.c.kind == kind,
            client_auth_attempts.c.key == key,
            client_auth_attempts.c.at > at - lim.window,
        )
        if kind != "signup":
            q = q.where(client_auth_attempts.c.ok.is_(False))
        wait = retry_after(list(conn.execute(q).scalars()), lim, at)
        if wait is not None:
            seconds = max(1, math.ceil(wait.total_seconds()))
            minutes = max(1, math.ceil(seconds / 60))
            raise ServiceError(
                "too_many_attempts",
                f"Too many {LIMIT_WORDS[kind]}. Please try again in {minutes} "
                f"minute{'s' if minutes != 1 else ''}.",
                429,
                retry_after_s=seconds,
            )


def record_attempt(conn: Connection, kind: str, keys: dict[str, str], ok: bool, at: datetime) -> None:
    for key in keys.values():
        conn.execute(client_auth_attempts.insert().values(kind=kind, key=key, ok=ok, at=at))
        conn.execute(
            delete(client_auth_attempts).where(
                client_auth_attempts.c.kind == kind,
                client_auth_attempts.c.key == key,
                client_auth_attempts.c.at < at - ATTEMPTS_KEPT,
            )
        )


# --- sessions ------------------------------------------------------------------------------------------------


def _live_account(conn: Connection, email: str, lock: bool = False):
    q = select(client_accounts).where(
        func.lower(client_accounts.c.email) == email_key(email), client_accounts.c.deleted_at.is_(None)
    )
    return conn.execute(q.with_for_update() if lock else q).first()


def _account(conn: Connection, account_id: str):
    return conn.execute(select(client_accounts).where(client_accounts.c.id == account_id)).first()


def open_session(conn: Connection, account_id: str, ip: str | None, user_agent: str | None) -> dict:
    token = secrets.token_urlsafe(32)
    at = now()
    expires = at + SESSION_TTL
    conn.execute(
        client_sessions.insert().values(
            token_hash=token_hash(token),
            account_id=account_id,
            created_at=at,
            expires_at=expires,
            last_seen_at=at,
            ip=(ip or None) and ip[:64],
            user_agent=(user_agent or None) and user_agent[:300],
        )
    )
    return {"token": token, "expires_at": iso(expires)}


def _signed_in(conn: Connection, account_id: str, ip: str, user_agent: str | None) -> dict:
    at = now()
    session = open_session(conn, account_id, ip, user_agent)
    conn.execute(update(client_accounts).where(client_accounts.c.id == account_id).values(last_signin_at=at))
    return {"session": session, "account": account_view(_account(conn, account_id))}


SIGNED_OUT = ("signed_out", "Your session has ended. Please sign in again.", 401)
ON_HOLD = ("account_disabled", "This account is on hold. Please contact RamSpan to continue.", 403)


def client_for_session(ctx: AppContext, token: str | None) -> Client:
    """The account behind a session token. A session lasts 30 days; its last use is noted at most once a
    minute."""
    if not token or len(token) > 200:
        raise ServiceError(*SIGNED_OUT)
    h = token_hash(token)
    at = now()
    with tx(ctx.engine) as conn:
        s = conn.execute(select(client_sessions).where(client_sessions.c.token_hash == h)).first()
        if s is None or s.revoked_at is not None or s.expires_at <= at:
            raise ServiceError(*SIGNED_OUT)
        account = _account(conn, s.account_id)
        if account is None or account.deleted_at is not None:
            raise ServiceError(*SIGNED_OUT)
        if account.disabled_at is not None:
            raise ServiceError(*ON_HOLD)
        if s.last_seen_at is None or at - s.last_seen_at >= SEEN_EVERY:
            conn.execute(
                update(client_sessions).where(client_sessions.c.token_hash == h).values(last_seen_at=at)
            )
    return Client(account, h)


# --- sign-up, sign-in, sign-out ------------------------------------------------------------------------------


def signup(ctx: AppContext, body: SignupIn, ip: str, user_agent: str | None) -> dict:
    check_password(body.password, body.email)
    password_hash = hash_password(body.password)
    keys = _keys("signup", None, ip)
    at = now()
    taken = False
    with tx(ctx.engine) as conn:
        enforce_limits(conn, "signup", keys, at)
        account_id = new_id("cli")
        if _live_account(conn, body.email) is not None:
            taken = True
        else:
            try:
                with conn.begin_nested():
                    conn.execute(
                        client_accounts.insert().values(
                            id=account_id,
                            email=body.email,
                            name=body.name,
                            company=body.company,
                            job_title=body.job_title or None,
                            password_hash=password_hash,
                            source="signup",
                            created_at=at,
                            updated_at=at,
                        )
                    )
            except IntegrityError:
                taken = True  # the same address signed up a moment ago
        record_attempt(conn, "signup", keys, not taken, at)
        result = None if taken else _signed_in(conn, account_id, ip, user_agent)
    if taken:
        raise ServiceError("email_taken", "An account with this email exists. Sign in instead.", 409)
    return result


def signin(ctx: AppContext, body: SigninIn, ip: str, user_agent: str | None) -> dict:
    keys = _keys("signin", body.email, ip)
    at = now()
    with tx(ctx.engine) as conn:
        enforce_limits(conn, "signin", keys, at)
        account = _live_account(conn, body.email)
    ok = verify_password(body.password, account.password_hash if account else None)
    with tx(ctx.engine) as conn:
        record_attempt(conn, "signin", keys, ok, at)
        on_hold = ok and account.disabled_at is not None
        result = _signed_in(conn, account.id, ip, user_agent) if ok and not on_hold else None
    if not ok:
        raise ServiceError("bad_credentials", "The email or password is incorrect.", 401)
    if on_hold:
        raise ServiceError(*ON_HOLD)
    return result


def signout(ctx: AppContext, token: str | None) -> dict:
    if token:
        with tx(ctx.engine) as conn:
            conn.execute(
                update(client_sessions)
                .where(
                    client_sessions.c.token_hash == token_hash(token), client_sessions.c.revoked_at.is_(None)
                )
                .values(revoked_at=now())
            )
    return {"ok": True}


# --- the account ---------------------------------------------------------------------------------------------


def me(ctx: AppContext, client: Client) -> dict:
    with tx(ctx.engine) as conn:
        return {"account": account_view(_account(conn, client.id))}


def update_me(ctx: AppContext, client: Client, body: ProfileIn) -> dict:
    sent = body.model_fields_set
    values: dict = {}
    for field in ("name", "company"):
        if field in sent and getattr(body, field) is not None:
            values[field] = getattr(body, field)
    for field in ("job_title", "phone"):
        if field in sent:
            values[field] = getattr(body, field) or None  # an empty value clears it
    with tx(ctx.engine) as conn:
        if values:
            conn.execute(
                update(client_accounts)
                .where(client_accounts.c.id == client.id)
                .values(**values, updated_at=now())
            )
        return {"account": account_view(_account(conn, client.id))}


def change_password(ctx: AppContext, client: Client, body: PasswordChangeIn, ip: str) -> dict:
    """A new password signs out every other session of the account."""
    email = client.account.email
    keys = _keys("signin", email, ip)
    at = now()
    with tx(ctx.engine) as conn:
        enforce_limits(conn, "signin", keys, at)
        stored = conn.execute(
            select(client_accounts.c.password_hash).where(client_accounts.c.id == client.id)
        ).scalar()
    ok = verify_password(body.current_password, stored)
    if not ok:
        with tx(ctx.engine) as conn:
            record_attempt(conn, "signin", keys, False, at)
        raise ServiceError("bad_credentials", "The current password is incorrect.", 401)
    check_password(body.new_password, email)
    new_hash = hash_password(body.new_password)
    with tx(ctx.engine) as conn:
        conn.execute(
            update(client_accounts)
            .where(client_accounts.c.id == client.id)
            .values(password_hash=new_hash, updated_at=at)
        )
        conn.execute(
            update(client_sessions)
            .where(
                client_sessions.c.account_id == client.id,
                client_sessions.c.token_hash != client.token_hash,
                client_sessions.c.revoked_at.is_(None),
            )
            .values(revoked_at=at)
        )
    return {"ok": True}


# --- invitation links ----------------------------------------------------------------------------------------

INVITE_INVALID = (
    "invite_invalid",
    "This invitation link has been used or has expired. Please ask RamSpan for a new one.",
    410,
)


def _open_invite(conn: Connection, token: str, at: datetime, lock: bool = False):
    if not token or len(token) > 200:
        return None, None
    q = select(client_invites).where(client_invites.c.token_hash == token_hash(token))
    invite = conn.execute(q.with_for_update() if lock else q).first()
    if invite is None or invite.used_at is not None or invite.expires_at <= at:
        return None, None
    account = _account(conn, invite.account_id)
    if account is None or account.deleted_at is not None:
        return None, None
    return invite, account


def invite_info(ctx: AppContext, token: str, ip: str) -> dict:
    keys = _keys("invite", None, ip)
    at = now()
    with tx(ctx.engine) as conn:
        enforce_limits(conn, "invite", keys, at)
        _, account = _open_invite(conn, token, at)
        if account is None:
            record_attempt(conn, "invite", keys, False, at)
    if account is None:
        raise ServiceError(*INVITE_INVALID)
    if account.disabled_at is not None:
        raise ServiceError(*ON_HOLD)
    return {"email": account.email, "name": account.name, "company": account.company}


def accept_invite(ctx: AppContext, token: str, body: InviteAcceptIn, ip: str, user_agent: str | None) -> dict:
    """Set the account's password from an invitation link and sign in. Every open link of the account is spent."""
    keys = _keys("invite", None, ip)
    at = now()
    with tx(ctx.engine) as conn:
        enforce_limits(conn, "invite", keys, at)
        _, account = _open_invite(conn, token, at)
        if account is None:
            record_attempt(conn, "invite", keys, False, at)
    if account is None:
        raise ServiceError(*INVITE_INVALID)
    if account.disabled_at is not None:
        raise ServiceError(*ON_HOLD)
    check_password(body.password, account.email)
    new_hash = hash_password(body.password)
    with tx(ctx.engine) as conn:
        invite, account = _open_invite(conn, token, at, lock=True)
        if invite is not None:
            conn.execute(
                update(client_accounts)
                .where(client_accounts.c.id == account.id)
                .values(password_hash=new_hash, updated_at=at)
            )
            conn.execute(
                update(client_invites)
                .where(client_invites.c.account_id == account.id, client_invites.c.used_at.is_(None))
                .values(used_at=at)
            )
            record_attempt(conn, "invite", keys, True, at)
            result = _signed_in(conn, account.id, ip, user_agent)
    if invite is None:  # spent by a second click a moment ago
        raise ServiceError(*INVITE_INVALID)
    return result

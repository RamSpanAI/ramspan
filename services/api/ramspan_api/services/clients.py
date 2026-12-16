"""Client accounts: companies that serve models on their own GPUs.

A client signs up with an email address and a password on ramspan.com, or accepts an invitation link, and the
site's servers then call this API with the client's session token. Passwords are stored as scrypt hashes and
session tokens as SHA-256 hashes. Sign-in and sign-up attempts are counted per email address and per network
address, so a burst of guesses waits a few minutes. A client who forgot their password asks for a new sign-in
link; RamSpan sends one to the account's email, and accepting it sets a new password.

A signed-in client describes a setup and asks for a profile of it, follows the request through its states, sees a
matching live profile's results and, once the request is accepted, the steps to run the champion on its own GPUs.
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
from typing import Annotated, Literal

from pydantic import BaseModel, BeforeValidator, Field, StringConstraints, field_validator
from ramspan_protocol.rules import ProfileVersion
from sqlalchemy import Connection, delete, func, select, update
from sqlalchemy.exc import IntegrityError

from ..store.db import new_id, now, tx
from ..store.schema import (
    champion_pointer,
    champions,
    client_accounts,
    client_auth_attempts,
    client_help_requests,
    client_invites,
    client_sessions,
    profile_request_events,
    profile_requests,
    profile_versions,
    submissions,
)
from . import client_mail
from .context import AppContext, ServiceError
from .public import champion_stack, engine_args_for
from .queue import current_champion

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
# counts unknown or spent links; password help counts every request.
LIMITS = {
    "signin": (Limit("email", 5, timedelta(minutes=15)), Limit("ip", 30, timedelta(minutes=15))),
    "signup": (Limit("ip", 5, timedelta(hours=1)),),
    "invite": (Limit("ip", 30, timedelta(minutes=15)),),
    "help": (Limit("email", 3, timedelta(hours=1)), Limit("ip", 10, timedelta(hours=1))),
}
LIMIT_WORDS = {
    "signin": "sign-in attempts",
    "signup": "sign-ups from this network",
    "invite": "link attempts",
    "help": "password requests",
}
COUNT_EVERY_ATTEMPT = ("signup", "help")

_EMAIL = re.compile(r"^[^@\s]{1,64}@[^@\s.]+(\.[^@\s.]+)+$")


def _text(max_length: int, min_length: int = 0):
    return Annotated[
        str,
        # PostgreSQL text holds every character but NUL
        StringConstraints(
            strip_whitespace=True, min_length=min_length, max_length=max_length, pattern=r"^[^\x00]*$"
        ),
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


class PasswordHelpIn(_EmailIn):
    email: Email


@dataclass(frozen=True)
class Client:
    """The signed-in client behind one API call."""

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


def _utf8(password: str) -> bytes:
    """Any string the JSON body carries, lone surrogates included, has bytes to hash."""
    return password.encode("utf-8", "surrogatepass")


def _b64(b: bytes) -> str:
    return base64.b64encode(b).decode()


def hash_password(password: str) -> str:
    """scrypt$N$r$p$salt$hash, salt and hash in base64."""
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(_utf8(password), salt=salt, n=SCRYPT_N, r=SCRYPT_R, p=SCRYPT_P, dklen=SCRYPT_DKLEN)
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
            _utf8(password),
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
    """An unknown email takes as long as a wrong password, so the timing keeps private which accounts exist."""
    salt = base64.b64decode(_FILLER.split("$")[4])
    hashlib.scrypt(_utf8(password), salt=salt, n=SCRYPT_N, r=SCRYPT_R, p=SCRYPT_P, dklen=SCRYPT_DKLEN)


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
        if kind not in COUNT_EVERY_ATTEMPT:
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

HANDLED_BY_CLIENT = "Client, back in with a link"
INVITE_INVALID = (
    "invite_invalid",
    "This invitation link has been used or has expired. Please ask RamSpan for a new one.",
    410,
)


def _open_invite(conn: Connection, token: str, at: datetime, lock: bool = False):
    """The link and its account while the link is open: unused, unexpired, and its account active. A newer
    link for the same account ends the earlier ones by expiring them."""
    if not token or len(token) > 200:
        return None, None
    q = select(client_invites).where(client_invites.c.token_hash == token_hash(token))
    invite = conn.execute(q.with_for_update() if lock else q).first()
    if invite is None or invite.used_at is not None or invite.expires_at <= at:
        return None, None
    account = _account(conn, invite.account_id)
    if account is None or account.deleted_at is not None or account.disabled_at is not None:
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
    return {
        "email": account.email,
        "name": account.name,
        "company": account.company,
        # a sign-in link for an account with a password sets a new one
        "has_password": account.password_hash is not None,
    }


def accept_invite(ctx: AppContext, token: str, body: InviteAcceptIn, ip: str, user_agent: str | None) -> dict:
    """Set the account's password from an invitation or sign-in link and sign in. Every open link of the account is
    spent, and every earlier session of the account signs out, so a new password starts afresh everywhere."""
    keys = _keys("invite", None, ip)
    at = now()
    with tx(ctx.engine) as conn:
        enforce_limits(conn, "invite", keys, at)
        _, account = _open_invite(conn, token, at)
        if account is None:
            record_attempt(conn, "invite", keys, False, at)
    if account is None:
        raise ServiceError(*INVITE_INVALID)
    check_password(body.password, account.email)
    new_hash = hash_password(body.password)
    with tx(ctx.engine) as conn:
        # the link must still be open when it is spent: checked and marked used in one transaction
        at = now()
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
            conn.execute(
                update(client_sessions)
                .where(client_sessions.c.account_id == account.id, client_sessions.c.revoked_at.is_(None))
                .values(revoked_at=at)
            )
            # a password request waiting for the team is answered: the client is back in
            conn.execute(
                update(client_help_requests)
                .where(
                    client_help_requests.c.account_id == account.id,
                    client_help_requests.c.handled_at.is_(None),
                )
                .values(handled_at=at, handled_by=HANDLED_BY_CLIENT)
            )
            record_attempt(conn, "invite", keys, True, at)
            result = _signed_in(conn, account.id, ip, user_agent)
    if invite is None:  # spent by a second click a moment ago
        raise ServiceError(*INVITE_INVALID)
    return result


RESET_BY = "Forgot password page"


def password_help(
    ctx: AppContext, body: PasswordHelpIn, ip: str
) -> tuple[dict, client_mail.ResetLink | None]:
    """A client who forgot their password asks for a new sign-in link. The answer is the same whether or not an
    account uses the address, so the form tells nobody which addresses have accounts.

    With email on (and within its daily budget) the account gets a reset link by email: it works once, for 60
    minutes, and only its hash is stored. The caller emails the returned link once the answer has left, so the
    answer takes the same time for every address. Otherwise, or for an address without an active account, one open
    help request per address waits for the team, as before email. ``delivery`` says which: ``email`` or ``team``."""
    keys = _keys("help", body.email, ip)
    at = now()
    link = None
    with tx(ctx.engine) as conn:
        enforce_limits(conn, "help", keys, at)
        record_attempt(conn, "help", keys, True, at)
        by_email = client_mail.reset_by_email(ctx, conn, email_key(body.email), at)
        account = _live_account(conn, body.email)
        if by_email and account is not None and account.disabled_at is None:
            token = secrets.token_urlsafe(32)
            conn.execute(
                client_invites.insert().values(
                    token_hash=token_hash(token),
                    account_id=account.id,
                    created_by=RESET_BY,
                    created_at=at,
                    expires_at=at + timedelta(minutes=client_mail.client_emails.RESET_MINUTES),
                )
            )
            link = client_mail.ResetLink(
                account_id=account.id,
                email=account.email,
                name=account.name,
                has_password=account.password_hash is not None,
                token=token,
            )
        else:
            client_mail.ask_the_team(conn, body.email, account.id if account is not None else None, at)
    return {"ok": True, "delivery": "email" if by_email else "team"}, link


# --- profile requests ----------------------------------------------------------------------------------------
#
# A client describes a setup (GPUs, model, engine, traffic, goals) and asks for a profile of it. A setup that runs
# on a live profile's GPU, model and engine matches it at once, and the client then sees that profile's results.
# The goals may name a target improvement; the team confirms it with the client on a call and records the agreed
# target on the request.

STATUS_LABELS = {
    "submitted": "Received",
    "checking": "Checking",
    "accepted": "Accepted",
    "live": "Miners competing",
    "improved": "Faster engine ready",
    "deployed": "Deployed",
    "declined": "Closed",
    "withdrawn": "Withdrawn",
}
STATUS_NOTES = {
    "submitted": "We have your request and will check it shortly.",
    "checking": "We're checking your setup.",
    "accepted": "Accepted. We're preparing your profile.",
    "live": "Your profile is live. Miners are competing to make it faster.",
    "improved": "A verified faster engine is ready for your setup.",
    "deployed": "The faster engine is running on your GPUs.",
    "declined": "This request is closed.",
    "withdrawn": "You withdrew this request.",
}
EDITABLE = ("submitted", "checking")
WITHDRAWABLE = ("submitted", "checking", "accepted", "live", "improved")
DEPLOYABLE = ("accepted", "live", "improved", "deployed")

GPUS = (
    ("h100_sxm", "H100 SXM 80GB", 80),
    ("h100_pcie", "H100 PCIe 80GB", 80),
    ("h100_nvl", "H100 NVL 94GB", 94),
    ("h200", "H200 141GB", 141),
    ("b200", "B200 192GB", 192),
    ("gb200", "GB200", None),
    ("a100_80", "A100 80GB", 80),
    ("a100_40", "A100 40GB", 40),
    ("l40s", "L40S 48GB", 48),
    ("l4", "L4 24GB", 24),
    ("rtx6000_ada", "RTX 6000 Ada 48GB", 48),
    ("other", "Other", None),
)
QUANTIZATIONS = (
    ("bf16", "BF16"),
    ("fp8", "FP8"),
    ("int8", "INT8"),
    ("int4", "INT4 (AWQ / GPTQ)"),
    ("other", "Other"),
)
ENGINES = (
    ("vllm", "vLLM"),
    ("sglang", "SGLang"),
    ("tensorrt_llm", "TensorRT-LLM"),
    ("tgi", "TGI"),
    ("other", "Other"),
)
WORKLOADS = (
    ("chat", "Chat assistants", "Conversations with people: short prompts, streamed answers."),
    ("rag", "Search and RAG", "Long prompts with retrieved documents, shorter answers."),
    ("agents", "Agents and tools", "Many steps with tool calls; the context grows with each step."),
    ("code", "Code", "Code completion and code chat over files and repositories."),
    ("batch", "Batch jobs", "Large offline jobs where throughput matters most."),
    ("other", "Other", "Something else: tell us about it in the notes."),
)
PRIORITIES = (
    (
        "more_requests",
        "Serve more requests per GPU",
        "The most requests each GPU serves within your latency.",
    ),
    ("lower_latency", "Faster responses", "A shorter wait for the first token and faster streaming."),
    ("lower_cost", "Lower cost per request", "The fewest GPU hours for the same traffic."),
)
GPU_LABEL = {i: label for i, label, _ in GPUS}
ENGINE_LABEL = dict(ENGINES)

GpuId = Literal[
    "h100_sxm",
    "h100_pcie",
    "h100_nvl",
    "h200",
    "b200",
    "gb200",
    "a100_80",
    "a100_40",
    "l40s",
    "l4",
    "rtx6000_ada",
    "other",
]
QuantizationId = Literal["bf16", "fp8", "int8", "int4", "other"]
EngineId = Literal["vllm", "sglang", "tensorrt_llm", "tgi", "other"]
WorkloadId = Literal["chat", "rag", "agents", "code", "batch", "other"]
PriorityId = Literal["more_requests", "lower_latency", "lower_cost"]
# a target improvement, in whole percent of extra capacity
TARGET_MIN, TARGET_MAX = 5, 300
# in a request's setup, next to what the client described: the target the RamSpan team agreed with the client,
# {"gain_pct": 25, "at": "<UTC time>", "by": "<name>"}. The client's own edits keep it.
AGREED_TARGET = "agreed_target"


def _blank_to_none(v):
    return (v.strip() or None) if isinstance(v, str) else v


def _optional_text(max_length: int):
    return Annotated[_text(max_length) | None, BeforeValidator(_blank_to_none)]


class GpuIn(BaseModel):
    model: GpuId
    other: _optional_text(120) = None
    count: int = Field(ge=1, le=100_000)


class ModelIn(BaseModel):
    name: _text(200, 2)
    quantization: QuantizationId
    context_tokens: int | None = Field(None, ge=1, le=10_000_000)


class EngineIn(BaseModel):
    name: EngineId
    version: _optional_text(40) = None
    other: _optional_text(120) = None


class TrafficIn(BaseModel):
    workloads: list[WorkloadId] = Field(min_length=1, max_length=6)
    prompt_tokens: int = Field(ge=1, le=1_000_000)
    output_tokens: int = Field(ge=1, le=200_000)
    peak_rps: float | None = Field(None, gt=0, le=10_000_000)
    multi_turn: bool = False

    @field_validator("workloads")
    @classmethod
    def _once_each(cls, v: list[str]) -> list[str]:
        return list(dict.fromkeys(v))


class GoalsIn(BaseModel):
    priority: PriorityId = "more_requests"
    ttft_ms: int | None = Field(None, ge=1, le=600_000)
    tokens_per_s: int | None = Field(None, ge=1, le=1_000_000)
    # the extra capacity the client aims for on the same GPUs, in whole percent (25 means +25%)
    target_gain_pct: int | None = Field(None, ge=TARGET_MIN, le=TARGET_MAX)


class Setup(BaseModel):
    gpu: GpuIn
    model: ModelIn
    engine: EngineIn
    traffic: TrafficIn
    goals: GoalsIn


class RequestIn(BaseModel):
    setup: Setup
    notes: _optional_text(5000) = None


class RequestEditIn(BaseModel):
    setup: Setup | None = None
    notes: _optional_text(5000) = None


class WithdrawIn(BaseModel):
    reason: _optional_text(1000) = None


def options(ctx: AppContext) -> dict:
    """What the request form offers, and the profiles that are live now."""
    with tx(ctx.engine) as conn:
        live = [v for p in active_profiles(conn) if (v := profile_live(ctx, conn, p)) is not None]
    return {
        "gpus": [{"id": i, "label": label, "memory_gb": gb} for i, label, gb in GPUS],
        "quantizations": [{"id": i, "label": label} for i, label in QUANTIZATIONS],
        "engines": [{"id": i, "label": label} for i, label in ENGINES],
        "workloads": [{"id": i, "label": label, "hint": hint} for i, label, hint in WORKLOADS],
        "priorities": [{"id": i, "label": label, "hint": hint} for i, label, hint in PRIORITIES],
        "open_profiles": live,
        # whether the portal's emails are on: a forgotten password then arrives as a link within seconds
        "email": {"on": ctx.mailer.on},
    }


# --- matching ------------------------------------------------------------------------------------------------


def _alnum(s: str) -> str:
    return re.sub(r"[^a-z0-9]", "", s.lower())


def gpu_base(name: str) -> str:
    """A GPU's name without the vendor, the memory size or a note in brackets: 'NVIDIA H100 PCIe 80GB (whole
    device)' and 'H100 PCIe 80GB' both give 'h100pcie'."""
    name = re.sub(r"\(.*?\)", " ", name)
    name = re.sub(r"\bnvidia\b", " ", name, flags=re.IGNORECASE)
    name = re.sub(r"\b\d+\s*gb\b", " ", name, flags=re.IGNORECASE)
    return _alnum(name)


GPU_BASES = {i: gpu_base(label) for i, label, _ in GPUS if i != "other"}
ENGINE_REPOS = {
    "vllm": "vllm",
    "sglang": "sglang",
    "tensorrtllm": "tensorrt_llm",
    "textgenerationinference": "tgi",
    "tgi": "tgi",
}


def engine_id_for(repo: str) -> str | None:
    """The form's engine id for an engine repository, e.g. vllm-project/vllm → vllm."""
    return ENGINE_REPOS.get(_alnum(repo.rstrip("/").rsplit("/", 1)[-1]))


@dataclass(frozen=True)
class ProfilePins:
    """What a live profile pins, in the request form's terms."""

    profile_id: str
    gpu: str | None  # a GPU id of the form, when the profile's GPU is one of them
    gpu_base: str
    model: str  # the model's repository id
    engine: str | None  # an engine id of the form


def gpu_name(profile, args: dict | None) -> str:
    """The profile's GPU as its engine arguments file names it, else as the profile names it."""
    return ((args or {}).get("gpu") or {}).get("name") or profile.hardware.gpu


def profile_pins(profile, args: dict | None) -> ProfilePins:
    base = gpu_base(gpu_name(profile, args))
    return ProfilePins(
        profile_id=profile.profile_id,
        gpu=next((i for i, b in GPU_BASES.items() if b == base), None),
        gpu_base=base,
        model=profile.model.repo,
        engine=engine_id_for(profile.engine.repo),
    )


def setup_matches(setup: dict, pins: ProfilePins) -> bool:
    """Same GPU, model and engine as the profile, case aside. The model matches by its repository id or by the
    last part of it ('Qwen/Qwen3.8-27B-FP8' or 'qwen3.8-27b-fp8'). The GPU count and engine version may differ:
    the profile measures one GPU, and its engine image comes with the deployment steps."""
    gpu, engine = setup["gpu"], setup["engine"]
    if gpu["model"] == "other":
        gpu_ok = bool(gpu.get("other")) and gpu_base(gpu["other"]) == pins.gpu_base
    else:
        gpu_ok = gpu["model"] == pins.gpu
    name = setup["model"]["name"].strip().lower()
    repo = pins.model.lower()
    model_ok = name in (repo, repo.rsplit("/", 1)[-1])
    engine_ok = pins.engine is not None and engine["name"] == pins.engine
    return gpu_ok and model_ok and engine_ok


def active_profiles(conn: Connection) -> list[ProfileVersion]:
    rows = conn.execute(
        select(profile_versions.c.body)
        .where(profile_versions.c.active)
        .order_by(profile_versions.c.profile_id)
    ).scalars()
    return [ProfileVersion.model_validate(b) for b in rows]


def active_profile(conn: Connection, profile_id: str | None) -> ProfileVersion | None:
    if not profile_id:
        return None
    body = conn.execute(
        select(profile_versions.c.body).where(
            profile_versions.c.profile_id == profile_id, profile_versions.c.active
        )
    ).scalar()
    return None if body is None else ProfileVersion.model_validate(body)


def match_profile(conn: Connection, setup: dict) -> str | None:
    for p in active_profiles(conn):
        if setup_matches(setup, profile_pins(p, engine_args_for(p))):
            return p.profile_id
    return None


# --- a live profile's results and its deployment -------------------------------------------------------------


def _rps(milli: int | None) -> float | None:
    return None if milli is None else round(milli / 1000, 3)


def hardware_label(profile, args: dict | None) -> str:
    return re.sub(r"\s*\(.*?\)\s*", " ", profile.hardware.gpu).strip() or gpu_name(profile, args)


def engine_label(profile) -> str:
    eid = engine_id_for(profile.engine.repo)
    name = ENGINE_LABEL.get(eid) if eid and eid != "other" else profile.engine.repo.rsplit("/", 1)[-1]
    return f"{name} {profile.engine.tag}"


def profile_live(ctx: AppContext, conn: Connection, profile) -> dict | None:
    """The profile's results as the public pages show them: the tuned baseline (champion v0), the current
    champion, the gain between the two and how many submissions miners have sent."""
    pid = profile.profile_id
    if (
        conn.execute(select(champion_pointer.c.version).where(champion_pointer.c.profile_id == pid)).scalar()
        is None
    ):
        return None
    champ = current_champion(conn, pid)
    baseline = conn.execute(
        select(champions.c.capacity_milli_rps).where(champions.c.profile_id == pid, champions.c.version == 0)
    ).scalar()
    champion = champ.capacity_milli_rps
    gain = round((champion / baseline - 1) * 100, 1) if baseline and champion else None
    total = conn.execute(
        select(func.count()).select_from(submissions).where(submissions.c.profile_id == pid)
    ).scalar()
    args = engine_args_for(profile)
    pins = profile_pins(profile, args)
    return {
        "profile_id": pid,
        "version": profile.version,
        "title": profile.title,
        "hardware": hardware_label(profile, args),
        "model": profile.model.repo,
        "engine": engine_label(profile),
        "baseline_rps": _rps(baseline),
        "champion_rps": _rps(champion),
        "gain_pct": gain,
        "champion_version": champ.version,
        "champion_since": iso(champ.promoted_at),
        "submissions_total": int(total or 0),
        "updated_at": iso(now()),
        # the request form's ids this profile matches, so a form can show the match while it is filled in
        "match": {"gpu": pins.gpu, "model": pins.model, "engine": pins.engine},
    }


def engine_image(profile, args: dict | None) -> str | None:
    """The engine's public image at the profile's engine tag, e.g. vllm/vllm-openai:v0.34.0."""
    pinned = ((args or {}).get("engine") or {}).get("image") or ""
    name = pinned.split("@", 1)[0]
    if ":" in name.rsplit("/", 1)[-1]:
        name = name.rsplit(":", 1)[0]
    if not name and engine_id_for(profile.engine.repo) == "vllm":
        name = "vllm/vllm-openai"
    return f"{name}:{profile.engine.tag}" if name else None


def flag_lines(args: dict) -> list[str]:
    """Engine arguments as command-line flags, one per entry ('--max-model-len 32768'); true is a bare flag."""
    out: list[str] = []
    for k, v in args.items():
        if v is True:
            out.append(f"--{k}")
        elif v is not False and v is not None:
            out.append(f"--{k} {v}")
    return out


SITE_PACKAGES = (
    "python3 -c 'import importlib.util, pathlib; "
    'print(pathlib.Path(importlib.util.find_spec("vllm").origin).parents[1])\''
)


def deploy_steps(ctx: AppContext, conn: Connection, profile) -> dict | None:
    """How to run the current champion on the client's own GPUs: the engine image, the champion's patches applied
    in order on top of it, and the profile's engine arguments."""
    args = engine_args_for(profile)
    base = engine_image(profile, args)
    if base is None:
        return None
    champ = current_champion(conn, profile.profile_id)
    stack = champion_stack(conn, profile.profile_id, champ.version)
    origin = ctx.settings.public_origin.rstrip("/")
    urls = [f"{origin}{p['download']}" for p in stack]
    digest = profile.engine.image_digest
    tag = f"ramspan-engine:champion-v{champ.version}"
    lines = [
        f"# RamSpan champion v{champ.version} for {profile.title} (profile {profile.profile_id} {profile.version})",
        f"FROM {base}@{digest}" if digest else f"FROM {base}",
    ]
    if stack:
        lines += [
            f"ADD {url} /tmp/ramspan/champion-v{p['version']}.tar.gz"
            for url, p in zip(urls, stack, strict=True)
        ]
        steps = [
            f"tar -xzf champion-v{p['version']}.tar.gz patch.diff && "
            'patch -d "$site" -p1 --forward --batch < patch.diff'
            for p in stack
        ]
        lines.append(
            "RUN set -e; \\\n"
            f'    site="$({SITE_PACKAGES})"; \\\n'
            "    cd /tmp/ramspan; \\\n" + "".join(f"    {s}; \\\n" for s in steps) + "    rm -rf /tmp/ramspan"
        )
    flags = flag_lines((args or {}).get("args") or {})
    model = [f"--model {profile.model.repo}", f"--revision {profile.model.revision}"]
    run = [
        f"docker build -t {tag} .",
        "docker run --gpus all --ipc=host -p 8000:8000 \\\n"
        "  -v ~/.cache/huggingface:/root/.cache/huggingface \\\n"
        f"  {tag} \\\n" + " \\\n".join(f"  {f}" for f in model + flags),
    ]
    patched = (
        f"The image is {ENGINE_LABEL.get(engine_id_for(profile.engine.repo) or '', 'the engine')} "
        f"{profile.engine.tag} with champion v{champ.version}'s code"
        if stack
        else f"The image is the tuned baseline, {engine_label(profile)}"
    )
    note = (
        f"{patched}. It serves the same OpenAI-compatible API, so your applications keep calling it as before. "
        f"The engine arguments are the profile's settings for one {hardware_label(profile, args)} with "
        f"{profile.model.repo}; add your usual serving options, such as the port or an API key."
    )
    return {
        "base_image": base,
        "patch_url": urls[-1] if urls else None,
        "patch_urls": urls,
        "engine_args": flags,
        "dockerfile": "\n".join(lines) + "\n",
        "run_command": "\n".join(run),
        "note": note,
    }


# --- the client's requests -----------------------------------------------------------------------------------


def request_title(setup: dict) -> str:
    """'8 × H100 SXM · Qwen/Qwen3.8-27B-FP8 · vLLM 0.34.0'."""
    gpu, engine = setup["gpu"], setup["engine"]
    if gpu["model"] == "other":
        gpu_text = gpu.get("other") or "Other GPU"
    else:
        gpu_text = re.sub(r"\s+\d+GB$", "", GPU_LABEL[gpu["model"]])
    engine_text = (
        (engine.get("other") or "Other engine") if engine["name"] == "other" else ENGINE_LABEL[engine["name"]]
    )
    if engine.get("version"):
        engine_text += f" {engine['version']}"
    return f"{gpu['count']} × {gpu_text} · {setup['model']['name']} · {engine_text}"


def _request_row(conn: Connection, client: Client, request_id: str, lock: bool = False):
    q = select(profile_requests).where(
        profile_requests.c.id == request_id, profile_requests.c.account_id == client.id
    )
    row = conn.execute(q.with_for_update() if lock else q).first()
    if row is None:
        raise ServiceError("not_found", "That request was not found in your account.", 404)
    return row


def request_summary(r) -> dict:
    return {
        "id": r.id,
        "status": r.status,
        "status_label": STATUS_LABELS[r.status],
        "title": request_title(r.setup),
        "matched": r.matched_profile_id is not None,
        "created_at": iso(r.created_at),
        "updated_at": iso(r.updated_at),
    }


def agreed_target(setup: dict) -> dict | None:
    """The target agreed with the client, as the portal shows it: its percent and when it was agreed."""
    agreed = setup.get(AGREED_TARGET)
    if not isinstance(agreed, dict):
        return None
    pct = agreed.get("gain_pct")
    if not isinstance(pct, int) or isinstance(pct, bool) or not TARGET_MIN <= pct <= TARGET_MAX:
        return None
    at = agreed.get("at")
    return {"gain_pct": pct, "at": at if isinstance(at, str) else None}


def request_detail(ctx: AppContext, conn: Connection, r) -> dict:
    events = conn.execute(
        select(profile_request_events)
        .where(profile_request_events.c.request_id == r.id)
        .order_by(profile_request_events.c.id)
    ).all()
    profile = active_profile(conn, r.profile_id) or active_profile(conn, r.matched_profile_id)
    note = STATUS_NOTES[r.status]
    if r.status == "declined":
        note = next((e.message for e in reversed(events) if e.status == "declined" and e.message), note)
    return {
        **request_summary(r),
        "status_note": note,
        "setup": {k: v for k, v in r.setup.items() if k != AGREED_TARGET},
        "agreed_target": agreed_target(r.setup),
        "notes": r.notes,
        "events": [
            {
                "at": iso(e.at),
                "status": e.status,
                "status_label": STATUS_LABELS.get(e.status, e.status),
                "actor_kind": e.actor_kind,
                "actor_name": e.actor_name,
                "message": e.message,
            }
            for e in events
        ],
        "profile": profile_live(ctx, conn, profile) if profile else None,
        "deploy": deploy_steps(ctx, conn, profile) if profile and r.status in DEPLOYABLE else None,
        "can_edit": r.status in EDITABLE,
        "can_withdraw": r.status in WITHDRAWABLE,
    }


def _event(conn: Connection, request_id: str, status: str, client: Client, message: str | None, at) -> None:
    conn.execute(
        profile_request_events.insert().values(
            request_id=request_id,
            at=at,
            status=status,
            actor_kind="client",
            actor_name=client.account.name,
            message=message,
        )
    )


def create_request(ctx: AppContext, client: Client, body: RequestIn) -> dict:
    setup = body.setup.model_dump(mode="json")
    at = now()
    with tx(ctx.engine) as conn:
        rid = new_id("req")
        conn.execute(
            profile_requests.insert().values(
                id=rid,
                account_id=client.id,
                status="submitted",
                setup=setup,
                notes=body.notes,
                matched_profile_id=match_profile(conn, setup),
                created_at=at,
                updated_at=at,
            )
        )
        _event(conn, rid, "submitted", client, None, at)
        return {"request": request_detail(ctx, conn, _request_row(conn, client, rid))}


def list_requests(ctx: AppContext, client: Client) -> dict:
    with tx(ctx.engine) as conn:
        rows = conn.execute(
            select(profile_requests)
            .where(profile_requests.c.account_id == client.id)
            .order_by(profile_requests.c.created_at.desc(), profile_requests.c.id.desc())
        ).all()
    return {"requests": [request_summary(r) for r in rows]}


def get_request(ctx: AppContext, client: Client, request_id: str) -> dict:
    with tx(ctx.engine) as conn:
        return {"request": request_detail(ctx, conn, _request_row(conn, client, request_id))}


def edit_request(ctx: AppContext, client: Client, request_id: str, body: RequestEditIn) -> dict:
    """A request's setup and notes can change while its status is Received or Checking."""
    sent = body.model_fields_set & {"setup", "notes"}
    if not sent or ("setup" in sent and body.setup is None and "notes" not in sent):
        raise ServiceError("invalid_input", "Please send the setup or the notes to change.", 422)
    at = now()
    with tx(ctx.engine) as conn:
        r = _request_row(conn, client, request_id, lock=True)
        if r.status not in EDITABLE:
            raise ServiceError(
                "not_editable",
                f"Requests can be edited while their status is Received or Checking; this one is "
                f"{STATUS_LABELS[r.status]}.",
                409,
            )
        values: dict = {"updated_at": at}
        if "setup" in sent and body.setup is not None:
            setup = body.setup.model_dump(mode="json")
            if AGREED_TARGET in r.setup:
                setup[AGREED_TARGET] = r.setup[AGREED_TARGET]  # the agreed target stays with the request
            values |= {"setup": setup, "matched_profile_id": match_profile(conn, setup)}
        if "notes" in sent:
            values["notes"] = body.notes
        conn.execute(update(profile_requests).where(profile_requests.c.id == r.id).values(**values))
        _event(conn, r.id, r.status, client, None, at)
        return {"request": request_detail(ctx, conn, _request_row(conn, client, r.id))}


def withdraw_request(ctx: AppContext, client: Client, request_id: str, body: WithdrawIn) -> dict:
    at = now()
    with tx(ctx.engine) as conn:
        r = _request_row(conn, client, request_id, lock=True)
        if r.status not in WITHDRAWABLE:
            raise ServiceError(
                "not_editable", f"This request is {STATUS_LABELS[r.status]}, so it stays as it is.", 409
            )
        conn.execute(
            update(profile_requests)
            .where(profile_requests.c.id == r.id)
            .values(status="withdrawn", updated_at=at)
        )
        _event(conn, r.id, "withdrawn", client, body.reason, at)
        return {"request": request_detail(ctx, conn, _request_row(conn, client, r.id))}

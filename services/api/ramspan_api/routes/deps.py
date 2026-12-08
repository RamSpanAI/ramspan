"""Shared dependencies: context, session, roles, idempotency, and worker and validator request signatures."""

from __future__ import annotations

import hashlib
import hmac
from typing import Any

from fastapi import Depends, Header, Request
from ramspan_protocol.canonical import signing_payload
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from ..services.auth import session_for
from ..services.context import AppContext, ServiceError
from ..services.validator_access import require_validator
from ..signing import verify_sr25519
from ..store.db import now, tx
from ..store.schema import idempotency, workers

SESSION_COOKIE = "ramspan_session"
WORKER_CLOCK_SKEW_S = 120


def get_ctx(request: Request) -> AppContext:
    return request.app.state.ctx


def session(request: Request, ctx: AppContext = Depends(get_ctx)) -> dict | None:
    return session_for(ctx, request.cookies.get(SESSION_COOKIE))


def require_session(sess: dict | None = Depends(session)) -> dict:
    if sess is None:
        raise ServiceError("unauthenticated", "sign in with your hotkey first", 401)
    return sess


def require_role(*roles: str):
    def dep(sess: dict = Depends(require_session)) -> dict:
        if not set(roles) & set(sess["roles"]):
            raise ServiceError("forbidden", f"this action needs the {' or '.join(roles)} role", 403)
        return sess

    return dep


def idempotent(ctx: AppContext, actor: str, route: str, key: str | None, produce) -> Any:
    """Store-and-replay: a refresh or double click cannot create a second admission or submission."""
    if not key:
        return produce()
    with tx(ctx.engine) as conn:
        prior = conn.execute(
            select(idempotency).where(
                idempotency.c.key == key, idempotency.c.actor == actor, idempotency.c.route == route
            )
        ).first()
        if prior:
            return {**prior.response, "idempotent_replay": True}
    result = produce()
    with tx(ctx.engine) as conn:
        conn.execute(
            insert(idempotency)
            .values(key=key, actor=actor, route=route, response=result)
            .on_conflict_do_nothing()
        )
    return result


def validator_reader(
    request: Request,
    ctx: AppContext = Depends(get_ctx),
    x_ramspan_hotkey: str | None = Header(None),
    x_ramspan_timestamp: str | None = Header(None),
    x_ramspan_signature: str | None = Header(None),
) -> str:
    """The weight result is served only to validators, who sign each read with their hotkey."""
    return require_validator(
        ctx, x_ramspan_hotkey, x_ramspan_timestamp, x_ramspan_signature, request.url.path
    )


async def worker_identity(
    request: Request,
    ctx: AppContext = Depends(get_ctx),
    x_ramspan_worker: str | None = Header(None),
    x_ramspan_timestamp: str | None = Header(None),
    x_ramspan_signature: str | None = Header(None),
) -> str:
    """A remote GPU worker is identified by the operator's worker door: the door forwards only what arrives through
    that worker's private tunnel and adds the worker's name and a secret only the operator holds, so the GPU host needs
    only its one-job passes. Any other worker signs every request with its registered key. The controller
    database stays with the operator."""
    door = request.headers.get("x-ramspan-door")
    if door is not None:
        key = ctx.settings.worker_door_key()
        if not key or not x_ramspan_worker or not hmac.compare_digest(door.encode(), key.encode()):
            raise ServiceError("bad_door", "this request did not come through a worker door", 401)
        with tx(ctx.engine) as conn:
            w = conn.execute(select(workers).where(workers.c.id == x_ramspan_worker)).first()
        if w is None or not w.enabled:
            raise ServiceError("unknown_worker", "worker is not registered or is disabled", 403)
        return x_ramspan_worker
    if not (x_ramspan_worker and x_ramspan_timestamp and x_ramspan_signature):
        raise ServiceError("unauthenticated", "worker signature headers are required", 401)
    try:
        ts = int(x_ramspan_timestamp)
    except ValueError as e:
        raise ServiceError("bad_timestamp", "invalid timestamp", 422) from e
    if abs(int(now().timestamp()) - ts) > WORKER_CLOCK_SKEW_S:
        raise ServiceError("stale_request", "worker request timestamp is outside the accepted window", 401)
    body = await request.body()
    with tx(ctx.engine) as conn:
        w = conn.execute(select(workers).where(workers.c.id == x_ramspan_worker)).first()
    if w is None or not w.enabled:
        raise ServiceError("unknown_worker", "worker is not registered or is disabled", 403)
    payload = signing_payload(
        "worker_request",
        ctx.settings.network,
        {
            "worker": x_ramspan_worker,
            "method": request.method,
            "path": request.url.path,
            "timestamp": ts,
            "body_sha256": hashlib.sha256(body).hexdigest(),
        },
    )
    try:
        sig = bytes.fromhex(x_ramspan_signature.removeprefix("0x"))
    except ValueError as e:
        raise ServiceError("bad_signature", "signature must be hex", 422) from e
    if not verify_sr25519(w.public_key, payload, sig):
        raise ServiceError("bad_signature", "worker signature does not verify", 401)
    return x_ramspan_worker

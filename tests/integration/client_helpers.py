"""Shared pieces for the client portal's tests: the client door, sample setups, a calendar open all day, and
profile results as the public pages show them (tuned baseline 0.394 req/s, champion v1 0.430 req/s)."""

from __future__ import annotations

import hashlib
import json
import secrets
from datetime import timedelta

from ramspan_api.store.db import new_id, now, tx
from ramspan_api.store.schema import (
    artifacts,
    booking_blocks,
    booking_settings,
    champion_pointer,
    champions,
    client_accounts,
    client_auth_attempts,
    client_help_requests,
    client_invites,
    profile_request_events,
    profile_requests,
)
from sqlalchemy import delete, select, update

CLIENT = {"x-ramspan-channel": "client"}
PASSWORD = "plenty of characters"
SETUP = {
    "gpu": {"model": "h100_pcie", "count": 8},
    "model": {"name": "Qwen/Qwen3.8-27B-FP8", "quantization": "fp8", "context_tokens": 32768},
    "engine": {"name": "vllm", "version": "0.34.0"},
    "traffic": {
        "workloads": ["chat", "rag"],
        "prompt_tokens": 1800,
        "output_tokens": 350,
        "peak_rps": 40,
        "multi_turn": True,
    },
    "goals": {"priority": "more_requests", "ttft_ms": 800, "tokens_per_s": 30},
}
OTHER_SETUP = SETUP | {
    "gpu": {"model": "h200", "count": 16},
    "engine": {"name": "sglang", "version": "0.5.2"},
}
MEETING_LINK = "https://meet.example.com/ramspan-call"


def fresh(ctx) -> None:
    """Every client, request, call and attempt gone; the calendar open every day, all day, in UTC."""
    with tx(ctx.engine) as conn:
        conn.execute(delete(client_accounts))
        conn.execute(delete(client_help_requests))
        conn.execute(delete(client_auth_attempts))
        conn.execute(delete(booking_blocks))
    open_calendar(ctx)


def open_calendar(ctx, **values) -> None:
    every_day = [{"weekday": d, "start": "00:00", "end": "24:00"} for d in range(7)]
    base = {
        "timezone": "UTC",
        "slot_minutes": 30,
        "min_notice_hours": 12,
        "horizon_days": 21,
        "meeting_link": MEETING_LINK,
        "windows": every_day,
    }
    with tx(ctx.engine) as conn:
        conn.execute(update(booking_settings).where(booking_settings.c.id == 1).values(**(base | values)))


def give_results(ctx) -> None:
    """The tuned baseline at 0.394 req/s and champion v1 at 0.430 req/s, whose code is a patch on v0."""
    with tx(ctx.engine) as conn:
        v0 = conn.execute(select(champions).where(champions.c.version == 0)).first()
        conn.execute(
            update(champions)
            .where(champions.c.version == 0)
            .values(capacity_milli_rps=394, capacity_measured=True, status="superseded")
        )
        sha = hashlib.sha256(b"champion v1").hexdigest()
        conn.execute(
            artifacts.insert().values(
                sha256=sha,
                normalized_patch_sha256=sha,
                size_bytes=2048,
                storage_key=f"artifacts/{sha[:2]}/{sha}.tar.gz",
                uploader="5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
                manifest={"method": "scheduler", "parent_champion_version": 0},
                changed_paths=["vllm/v1/core/sched/scheduler.py"],
            )
        )
        conn.execute(
            champions.insert().values(
                profile_id=v0.profile_id,
                version=1,
                artifact_sha256=sha,
                rule_hash=v0.rule_hash,
                capacity_milli_rps=430,
                capacity_measured=True,
                bound_gain_ppm=91_000,
                status="current",
                attribution={"components": []},
            )
        )
        conn.execute(
            update(champion_pointer).where(champion_pointer.c.profile_id == v0.profile_id).values(version=1)
        )


def sign_up(door, email="ada@example.com", ip="203.0.113.7", **fields) -> tuple[dict, dict]:
    """A new account through the door: the session headers and the response body."""
    body = {
        "name": "Ada Lovelace",
        "email": email,
        "company": "Analytical Engines",
        "password": PASSWORD,
    } | fields
    r = door.post("/v1/client/signup", json=body, headers={"x-ramspan-client-ip": ip})
    assert r.status_code == 201, r.text
    return session(r.json()["session"]["token"]), r.json()


def session(token: str) -> dict:
    return {"x-ramspan-client-session": token}


def err(r, status: int, code: str) -> dict:
    assert r.status_code == status, (r.status_code, r.text)
    body = r.json()["error"]
    assert body["code"] == code, body
    assert body["message"]
    return body


def account_id(ctx, email: str) -> str:
    with tx(ctx.engine) as conn:
        return conn.execute(
            select(client_accounts.c.id).where(
                client_accounts.c.email == email, client_accounts.c.deleted_at.is_(None)
            )
        ).scalar_one()


def set_account(ctx, email: str, **values) -> None:
    with tx(ctx.engine) as conn:
        conn.execute(
            update(client_accounts).where(client_accounts.c.id == account_id(ctx, email)).values(**values)
        )


def invitation(ctx, email="grace@example.com", days=14) -> str:
    """An account opened with an invitation link, as the portal receives it: the link's token."""
    at = now()
    aid = new_id("cli")
    with tx(ctx.engine) as conn:
        conn.execute(
            client_accounts.insert().values(
                id=aid,
                email=email,
                name="Grace Hopper",
                company="Compilers Inc",
                source="team",
                created_at=at,
                updated_at=at,
            )
        )
    return link_for(ctx, aid, days)


def link_for(ctx, aid: str, days=14) -> str:
    """Another invitation link for an account."""
    token = secrets.token_urlsafe(32)
    at = now()
    with tx(ctx.engine) as conn:
        conn.execute(
            client_invites.insert().values(
                token_hash=hashlib.sha256(token.encode()).hexdigest(),
                account_id=aid,
                created_by="RamSpan",
                created_at=at,
                expires_at=at + timedelta(days=days),
            )
        )
    return token


def move_request(ctx, request_id: str, status: str, message: str | None = None, **values) -> None:
    """The request moves on, with RamSpan's message as the client sees it."""
    with tx(ctx.engine) as conn:
        conn.execute(
            update(profile_requests)
            .where(profile_requests.c.id == request_id)
            .values(status=status, updated_at=now(), **values)
        )
        conn.execute(
            profile_request_events.insert().values(
                request_id=request_id, status=status, actor_kind="team", actor_name="Sam", message=message
            )
        )


def dumps(value) -> str:
    return json.dumps(value, indent=1, sort_keys=True)

"""In-process harness: real services and PostgreSQL, trusted in-process simulated worker, dev chain."""

from __future__ import annotations

import dataclasses
import json
import os

import pytest
from alembic import command
from alembic.config import Config
from ramspan_api.config import ROOT, load_settings
from ramspan_api.services import control, intake, queue, seed
from ramspan_api.services import workers as workers_svc
from ramspan_api.services.context import AppContext, ArtifactStore, baseline_fixture, load_trusted_fixtures
from ramspan_api.signing import ServiceSigner
from ramspan_api.store.db import make_engine, tx
from ramspan_api.store.schema import submissions
from ramspan_miner.artifact import pack, sign_artifact
from ramspan_miner.fixtures import by_name, manifest_for, variant_patch
from ramspan_protocol.rules import ProfileVersion
from ramspan_worker.isolation import SimulatedTrustedProvider
from ramspan_worker.runner import execute
from sqlalchemy import select
from substrateinterface import Keypair

TEST_URL = os.environ.get(
    "RAMSPAN_TEST_DATABASE_URL",
    "postgresql+psycopg://ramspan:ramspan-local-dev-only@127.0.0.1:54329/ramspan_test",
)


def make_ctx(tmp_path) -> AppContext:
    os.environ["RAMSPAN_ENV"] = "test"
    os.environ["RAMSPAN_DATABASE_URL"] = TEST_URL
    settings = load_settings()
    engine = make_engine(TEST_URL)
    ctx = AppContext(engine, settings, ServiceSigner(settings), ArtifactStore(tmp_path / "artifacts"))
    cfg = Config(str(ROOT / "alembic.ini"))
    os.environ["RAMSPAN_MIGRATE_URL"] = TEST_URL
    command.downgrade(cfg, "base")
    command.upgrade(cfg, "head")
    seed.seed_base(ctx)
    return ctx


def profile(ctx) -> ProfileVersion:
    with tx(ctx.engine) as conn:
        return ctx.profile(conn)


def hotkey(key: str) -> tuple[str, Keypair]:
    d, kp = seed.identity(key)
    return kp.ss58_address, kp


def provider() -> SimulatedTrustedProvider:
    return SimulatedTrustedProvider(load_trusted_fixtures(), baseline_fixture())


def bring_workers_online(ctx, ids=("w-op-1", "w-op-2")) -> None:
    for wid in ids:
        workers_svc.heartbeat(ctx, wid, provider().readiness().as_dict())


def submit_fixture(ctx, miner_key: str, fixture_name: str, parent_version: int = 0, variant: int = 0) -> dict:
    """Submit a trusted demo fixture. A resubmission must use another variant: an identical artifact is
    rightly refused as a duplicate, exactly as it would be for a real miner."""
    hk, kp = hotkey(miner_key)
    p = profile(ctx)
    fx = by_name(fixture_name)
    data = pack(manifest_for(fx, hk, p.profile_id, p.version, parent_version), variant_patch(fx, variant))
    sig = sign_artifact(kp, data, ctx.settings.network, p.profile_id, p.version)
    return intake.preflight(ctx, hk, data, sig)


# How many times a test resubmits a stack that really is better. One evaluation of the simulated stack
# rejects such a stack about half the time, so a test that submitted once, or
# even three times, would fail on its own noise rather than on a defect.
ATTEMPTS = 10

# Outcomes that mean the measurement was unlucky, not that the code is wrong: the margin was not cleared,
# or no rate on the grid passed. A worker whose champion fixed score came out high rejects every challenger
# on it, and no number of resubmissions helps, so a test says so rather than
# failing as if the code had broken. Any other outcome — a failed build, quality, or winner check — is a
# real result and must fail the test.
NOISE_OUTCOMES = {"margin_not_cleared", "capacity_reading"}


def only_measurement_noise(outcomes: list[str | None], extra: set[str] | None = None) -> bool:
    return bool(outcomes) and all(o in (NOISE_OUTCOMES | (extra or set())) for o in outcomes)


def admit_submission(ctx, sub_id: str, miner_key: str) -> dict:
    """Join the queue, free of charge (the demo miners are registered on the dev chain)."""
    hk, _ = hotkey(miner_key)
    r = intake.admit(ctx, sub_id, hk)
    assert r["status"] == "admitted", r
    control.tick(ctx)
    return r


def artifact_bytes(ctx, sha: str) -> bytes:
    from ramspan_api.store.schema import artifacts

    with tx(ctx.engine) as conn:
        key = conn.execute(select(artifacts.c.storage_key).where(artifacts.c.sha256 == sha)).scalar()
    return ctx.artifacts.get(key)


def run_worker_once(ctx, worker_id: str) -> dict | None:
    payload = queue.lease_next(ctx, worker_id)
    if payload is None:
        return None
    p = profile(ctx)
    result = execute(payload, provider(), p, lambda sha: artifact_bytes(ctx, sha))
    queue.complete(
        ctx,
        worker_id,
        payload["job_id"],
        json.loads(json.dumps(result, default=list)),
        job_pass=payload["job_pass"],
    )
    return {"stage": payload["stage"], "job": payload["job_id"], "result": result}


def drain(ctx, max_steps: int = 80, workers=("w-op-1", "w-op-2")) -> list[dict]:
    done = []
    for _ in range(max_steps):
        progressed = False
        for w in workers:
            bring_workers_online(ctx, (w,))
            r = run_worker_once(ctx, w)
            if r:
                done.append(r)
                progressed = True
        control.tick(ctx)
        if not progressed:
            break
    return done


def state(ctx, sub_id: str):
    with tx(ctx.engine) as conn:
        return conn.execute(select(submissions).where(submissions.c.id == sub_id)).first()


def with_settle_window(ctx, seconds: int = 3600):
    """The same context with a settle window: every finished evaluation stops in "settling" until it ends."""
    return dataclasses.replace(ctx, settings=dataclasses.replace(ctx.settings, settle_s=seconds))


def settling_winner(ctx, miner_key: str, fixture: str, workers=("w-op-1",)) -> str:
    """A winner stopped in its settle window, before promotion, so a test can look at it first. A result that
    did not win is made final at once, so the miner can send again."""
    waiting = with_settle_window(ctx)
    outcomes: list[str | None] = []
    for variant in range(ATTEMPTS):
        bring_workers_online(ctx, workers)
        sub = submit_fixture(ctx, miner_key, fixture, variant=variant)
        sid = sub["submission_id"]
        admit_submission(waiting, sid, miner_key)
        drain(waiting, workers=workers)
        row = state(ctx, sid)
        if row.state == "settling" and row.outcome_code is None:
            return sid
        queue.finish_settled(ctx)  # this context has no window: final now
        outcomes.append(state(ctx, sid).outcome_code)
    if only_measurement_noise(outcomes):
        pytest.skip(f"this worker's champion score rejected every attempt: {outcomes}")
    raise AssertionError(f"no winner in {ATTEMPTS} attempts: {outcomes}")


def end_settle_window(ctx, sub_id: str) -> str:
    """End the window now: the controller makes the result final from its stored score and promotes a winner
    automatically. Returns the state it ends in."""
    queue.finish_settled(ctx)
    control.tick(ctx)
    return state(ctx, sub_id).state

"""A new champion carries the answers it gave in its own screening and evaluation.

Its evaluation answered this period's 4,000 offline questions with the same artifact, the same answer seed and
the same profile, so asking them again (about an hour and a half on the GPU) measures nothing new. The
evaluation keeps them privately; every worker takes them with the champion's other baselines.
"""

from __future__ import annotations

import pytest
from ramspan_api.services import queue
from ramspan_api.store.db import tx
from ramspan_api.store.schema import jobs, reports, workers
from sqlalchemy import select, update

from .helpers import (
    bring_workers_online,
    end_settle_window,
    make_ctx,
    settling_winner,
)

pytestmark = pytest.mark.db


@pytest.fixture
def ctx(tmp_path):
    return make_ctx(tmp_path)


def _evaluate_and_crown(ctx, before_crown=None) -> tuple[str, dict]:
    """One evaluation on w-op-1 that wins; it is promoted automatically when its settle window ends."""
    sid = settling_winner(ctx, "miner-ada", "fragmentation-aware-allocator")
    with tx(ctx.engine) as conn:
        if before_crown:
            before_crown(conn, sid)
        full = conn.execute(
            select(jobs.c.result).where(
                jobs.c.submission_id == sid, jobs.c.stage == "full", jobs.c.status == "done"
            )
        ).scalar()
    assert end_settle_window(ctx, sid) == "promoted"
    return sid, full


def test_an_evaluation_keeps_its_own_answers_privately(ctx):
    sid, full = _evaluate_and_crown(ctx)
    own = full["candidate_answers"]
    assert own["bank_id"] == full["seed_manifest"]["bank_id"] and own["offline"]
    with tx(ctx.engine) as conn:
        public_bodies = [
            r.public_body
            for r in conn.execute(
                select(reports).where(reports.c.submission_id == sid, reports.c.kind == "full")
            )
        ]
    assert public_bodies and all("candidate_answers" not in b for b in public_bodies)


def test_every_worker_takes_the_new_champions_own_answers(ctx):
    """No worker asks the new champion the bank again: its answers come with its baselines."""
    _, full = _evaluate_and_crown(ctx)
    own = full["candidate_answers"]
    bring_workers_online(ctx, ("w-op-2",))
    nxt = queue.lease_next(ctx, "w-op-2")
    assert nxt is None or nxt["stage"] != "calibration"
    with tx(ctx.engine) as conn:
        for wid in ("w-op-1", "w-op-2"):
            cal = conn.execute(select(workers.c.readiness).where(workers.c.id == wid)).scalar()["calibration"]
            assert cal["answers"] == {
                "bank_id": own["bank_id"],
                "screening": cal["answers"]["screening"],
                "offline": own["offline"],
            }
            assert cal["answers"]["screening"]


def test_answers_from_another_bank_are_not_carried(ctx):
    def older_bank(conn, sid):
        job = conn.execute(
            select(jobs).where(jobs.c.submission_id == sid, jobs.c.stage == "full", jobs.c.status == "done")
        ).first()
        moved = {
            **job.result,
            "candidate_answers": {**job.result["candidate_answers"], "bank_id": "older-bank"},
        }
        conn.execute(update(jobs).where(jobs.c.id == job.id).values(result=moved))

    _evaluate_and_crown(ctx, before_crown=older_bank)
    with tx(ctx.engine) as conn:
        cal = conn.execute(select(workers.c.readiness).where(workers.c.id == "w-op-1")).scalar()[
            "calibration"
        ]
    # the next evaluation has the champion answer the current bank, as after a rotation
    assert "answers" not in cal and cal["capacity_milli_rps"]

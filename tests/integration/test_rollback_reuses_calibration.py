"""An emergency rollback restores a stack that was already measured: no calibration.

The restored version carries the baselines of the version it restores, and every worker of the profile takes
them, so the queue goes on at once. A champion from before champions carried their baselines falls back on the
latest calibration of the same stack; a calibration still running at the rollback is cancelled, and its
worker is told to stop.
"""

from __future__ import annotations

import pytest
from ramspan_api.services import queue, settlement
from ramspan_api.services.context import ServiceError
from ramspan_api.services.queue import current_champion
from ramspan_api.store.db import tx
from ramspan_api.store.schema import champions, jobs, workers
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


def _crown_a_winner(ctx) -> None:
    """v0 is calibrated on w-op-1 on the way; a winner is promoted automatically and becomes v1."""
    sid = settling_winner(ctx, "miner-ada", "fragmentation-aware-allocator")
    assert end_settle_window(ctx, sid) == "promoted"


def _v0_calibration(ctx) -> dict:
    with tx(ctx.engine) as conn:
        return conn.execute(
            select(jobs.c.result).where(
                jobs.c.stage == "calibration",
                jobs.c.status == "done",
                jobs.c.champion_version == 0,
                jobs.c.lease_worker == "w-op-1",
            )
        ).scalar()


def _rollback(ctx) -> dict:
    with tx(ctx.engine) as conn:
        pid = conn.execute(select(workers.c.profile_id).where(workers.c.id == "w-op-1")).scalar()
        return settlement.suspend_and_rollback(conn, ctx, pid, "owner", "a flaw found in version 1", False)


def test_a_rollback_restores_the_baselines_and_no_worker_calibrates(ctx):
    _crown_a_winner(ctx)
    v0 = _v0_calibration(ctx)
    assert v0 and v0["capacity_milli_rps"]
    bring_workers_online(ctx, ("w-op-2",))
    out = _rollback(ctx)
    assert out["current_version"] == 2 and {"w-op-1", "w-op-2"} <= set(out["calibration_reused_on"])
    with tx(ctx.engine) as conn:
        pid = conn.execute(select(workers.c.profile_id).where(workers.c.id == "w-op-1")).scalar()
        champ = current_champion(conn, pid)
        v0_row = conn.execute(select(champions).where(champions.c.version == 0)).first()
    # the restored version is v0's stack with v0's measured score and baselines
    assert champ.version == 2 and champ.capacity_milli_rps == v0["capacity_milli_rps"]
    assert champ.capacity_measured and champ.baselines == v0_row.baselines
    for wid in ("w-op-1", "w-op-2"):
        nxt = queue.lease_next(ctx, wid)
        assert nxt is None or nxt["stage"] != "calibration"
        with tx(ctx.engine) as conn:
            w = conn.execute(select(workers).where(workers.c.id == wid)).first()
        assert w.calibrated_champion_version == 2
        assert w.readiness["calibration"]["capacity_milli_rps"] == v0["capacity_milli_rps"]
        assert w.readiness["calibration"]["tight_capacity_milli_rps"] == v0["tight_capacity_milli_rps"]


def test_a_rollback_of_a_champion_without_baselines_stops_its_running_calibration(ctx):
    """A champion from before champions carried their baselines: a worker is still measuring it at the rollback.
    The restored stack falls back on its earlier calibration, and the running one is cancelled."""
    _crown_a_winner(ctx)
    v0 = _v0_calibration(ctx)
    with tx(ctx.engine) as conn:
        conn.execute(update(champions).values(baselines=None))
        conn.execute(update(workers).where(workers.c.id == "w-op-2").values(calibrated_champion_version=None))
    bring_workers_online(ctx, ("w-op-2",))
    running = queue.lease_next(ctx, "w-op-2")
    assert running["stage"] == "calibration" and running["champion"]["version"] == 1

    out = _rollback(ctx)
    assert out["current_version"] == 2 and "w-op-1" in out["calibration_reused_on"]
    with tx(ctx.engine) as conn:
        champ = conn.execute(select(champions).where(champions.c.version == 2)).first()
        v1_cal = conn.execute(select(jobs.c.status).where(jobs.c.id == running["job_id"])).scalar()
    assert champ.baselines["capacity_milli_rps"] == v0["capacity_milli_rps"]
    assert champ.baselines["tight_capacity_milli_rps"] == v0["tight_capacity_milli_rps"]
    # v1's calibration is cancelled, and its worker is told to stop at its next report
    assert v1_cal == "cancelled"
    with pytest.raises(ServiceError) as e:
        queue.progress(
            ctx,
            "w-op-2",
            running["job_id"],
            {"step": "champion_tight_score", "run": 2},
            job_pass=running["job_pass"],
        )
    assert (e.value.code, e.value.status) == ("job_cancelled", 410)
    # its late result changes nothing
    queue.complete(
        ctx,
        "w-op-2",
        running["job_id"],
        {"stage": "calibration", "capacity_milli_rps": 1},
        job_pass=running["job_pass"],
    )
    for wid in ("w-op-1", "w-op-2"):
        nxt = queue.lease_next(ctx, wid)
        assert nxt is None or nxt["stage"] != "calibration"
        with tx(ctx.engine) as conn:
            w = conn.execute(select(workers).where(workers.c.id == wid)).first()
        assert w.calibrated_champion_version == 2
        assert w.readiness["calibration"]["capacity_milli_rps"] == v0["capacity_milli_rps"]

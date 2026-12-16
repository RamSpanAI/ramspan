"""With a settle window configured, every finished evaluation, winner or not, settles before it is final. While it
settles it shows as "Evaluating" and nothing about its result is public. When the window ends the controller
makes it final from the score stored then, and a winner is promoted automatically."""

from __future__ import annotations

from datetime import timedelta

import pytest
from ramspan_api.services import control, public
from ramspan_api.services.queue import CHECK_FAILURES, current_champion, finish_settled
from ramspan_api.store.db import now, tx
from ramspan_api.store.schema import audit_events, submissions
from sqlalchemy import select, update

from .helpers import (
    ATTEMPTS,
    admit_submission,
    bring_workers_online,
    drain,
    end_settle_window,
    make_ctx,
    profile,
    settling_winner,
    state,
    submit_fixture,
    with_settle_window,
)

pytestmark = pytest.mark.db
WINDOW_S = 180


@pytest.fixture
def base(tmp_path):
    """No settle window: a tick makes every settling result final at once."""
    return make_ctx(tmp_path)


@pytest.fixture
def ctx(base):
    return with_settle_window(base, WINDOW_S)


def _store_score(ctx, sid: str, gain_ppm: int) -> None:
    with tx(ctx.engine) as conn:
        conn.execute(update(submissions).where(submissions.c.id == sid).values(bound_gain_ppm=gain_ppm))


def _champion(ctx):
    with tx(ctx.engine) as conn:
        return current_champion(conn, ctx.profile(conn).profile_id)


def _assert_unpublished(ctx, sid: str) -> None:
    row = next(i for i in public.dashboard(ctx)["items"] if i["submission_id"] == sid)
    assert row["state_label"] == "Evaluating"
    assert row["bound_gain_ppm"] is None and row["first_gain_ppm"] is None and row["outcome"] is None
    view = public.submission_view(ctx, sid, None, set())
    assert view["state_label"] == "Evaluating"
    assert view["outcome"] == {"code": None, "summary": None}
    assert all(c["challenger_milli_rps"] is None for c in view["comparisons"])
    assert all(p["body"] is None for p in view["reports"] if p["kind"] == "full")
    with tx(ctx.engine) as conn:
        done = conn.execute(
            select(audit_events.c.data).where(
                audit_events.c.subject_id == sid,
                audit_events.c.action == "evaluation_done",
                audit_events.c.public,
            )
        ).scalar_one()
    assert set(done) == {"readings"}, done  # neither the gain nor whether it won


def test_a_result_that_did_not_win_settles_then_is_final_as_evaluated(ctx):
    bring_workers_online(ctx)
    sub = submit_fixture(ctx, "miner-bao", "evict-quarter")
    admit_submission(ctx, sub["submission_id"], "miner-bao")
    drain(ctx)
    sid = sub["submission_id"]
    settling = state(ctx, sid)
    assert settling.state == "settling" and settling.outcome_code, (settling.state, settling.outcome_code)
    _assert_unpublished(ctx, sid)
    assert public.dashboard(ctx)["rejection_reasons"] == []  # not rejected yet: still evaluating

    # within the window a tick leaves it; after the window it is final, with the outcome it was evaluated with
    assert control.tick(ctx)["results_final"] == 0
    with tx(ctx.engine) as conn:
        conn.execute(
            update(submissions)
            .where(submissions.c.id == sid)
            .values(updated_at=now() - timedelta(seconds=WINDOW_S + 1))
        )
    assert control.tick(ctx)["results_final"] == 1
    final = state(ctx, sid)
    assert final.state == "not_promoted" and final.outcome_code == settling.outcome_code
    assert final.outcome_summary == settling.outcome_summary
    row = next(i for i in public.dashboard(ctx)["items"] if i["submission_id"] == sid)
    assert row["outcome"]["code"] == settling.outcome_code


def test_a_winner_settles_unpublished_then_is_promoted_automatically(base, ctx):
    sid = settling_winner(base, "miner-ada", "fragmentation-aware-allocator", workers=("w-op-1", "w-op-2"))
    _assert_unpublished(ctx, sid)
    assert control.tick(ctx)["results_final"] == 0
    assert state(ctx, sid).state == "settling" and _champion(ctx).version == 0
    with tx(ctx.engine) as conn:
        conn.execute(
            update(submissions)
            .where(submissions.c.id == sid)
            .values(updated_at=now() - timedelta(seconds=WINDOW_S + 1))
        )
    # the window ends and the same tick promotes it: nothing outside the controller takes part
    assert control.tick(ctx)["results_final"] == 1
    final = state(ctx, sid)
    assert final.state == "promoted" and final.outcome_code == "promoted"
    assert _champion(ctx).submission_id == sid


def test_a_settling_winner_is_decided_on_the_score_stored_when_the_window_ends(base):
    sid = settling_winner(base, "miner-ada", "fragmentation-aware-allocator")
    v0 = _champion(base)
    assert profile(base).replacement.delta_ppm > 10_000
    _store_score(base, sid, 10_000)  # the stored score changes while it settles
    assert end_settle_window(base, sid) == "not_promoted"
    final = state(base, sid)
    assert final.bound_gain_ppm == 10_000 and final.outcome_code == "margin_not_cleared"
    assert "1.00%" in final.outcome_summary, final.outcome_summary
    assert _champion(base).version == v0.version


def test_a_settling_winner_is_promoted_with_the_score_stored_at_the_end_not_the_one_it_settled_with(base):
    sid = settling_winner(base, "miner-ada", "fragmentation-aware-allocator")
    v0 = _champion(base)
    _store_score(base, sid, 200_000)
    assert end_settle_window(base, sid) == "promoted"
    champ = _champion(base)
    assert champ.version == v0.version + 1 and champ.bound_gain_ppm == 200_000
    assert champ.capacity_milli_rps == int(v0.capacity_milli_rps * 1.2)


def test_a_result_that_did_not_win_is_promoted_when_its_stored_score_clears_the_rule(base, ctx, monkeypatch):
    from dataclasses import replace

    from ramspan_evaluator import pipeline

    original = pipeline._reading

    def level_reading(params, rps, profile, seed, budget, *args, **kwargs):
        cap, runs = original(params, rps, profile, seed, budget, *args, **kwargs)
        if ":reading" in seed and budget == pipeline.FULL_BUDGET_GIB:
            return replace(cap, capacity_rps=rps), runs  # level with the champion: no gain
        return cap, runs

    monkeypatch.setattr(pipeline, "_reading", level_reading)
    bring_workers_online(ctx)
    sub = submit_fixture(ctx, "miner-ada", "fragmentation-aware-allocator")
    sid = sub["submission_id"]
    admit_submission(ctx, sid, "miner-ada")
    drain(ctx)
    settling = state(ctx, sid)
    assert settling.state == "settling" and settling.outcome_code == "margin_not_cleared", settling
    _store_score(ctx, sid, 120_000)
    assert end_settle_window(base, sid) == "promoted"
    assert _champion(base).bound_gain_ppm == 120_000


def _a_result_that_failed_a_check(base, ctx):
    outcomes = []
    for variant in range(ATTEMPTS):  # the simulation is noisy: an attempt can end on the reading instead
        bring_workers_online(ctx)
        sub = submit_fixture(ctx, "miner-bao", "evict-quarter", variant=variant)
        sid = sub["submission_id"]
        admit_submission(ctx, sid, "miner-bao")
        drain(ctx)
        settling = state(ctx, sid)
        if settling.state == "settling" and settling.outcome_code in CHECK_FAILURES:
            break
        outcomes.append(settling.outcome_code)
        finish_settled(base)
    else:
        pytest.skip(f"no attempt ended on a failed check: {outcomes}")
    return sid, settling


def test_a_result_that_failed_a_check_keeps_its_outcome_when_its_score_is_not_set_again(base, ctx):
    sid, settling = _a_result_that_failed_a_check(base, ctx)
    assert end_settle_window(base, sid) == "not_promoted"
    final = state(base, sid)
    assert final.outcome_code == settling.outcome_code and final.outcome_summary == settling.outcome_summary
    assert _champion(base).version == 0


def test_a_result_that_failed_a_check_is_decided_on_a_score_set_during_the_window(base, ctx):
    sid, _ = _a_result_that_failed_a_check(base, ctx)
    _store_score(ctx, sid, 500_000)
    assert end_settle_window(base, sid) == "promoted"
    assert _champion(base).bound_gain_ppm == 500_000

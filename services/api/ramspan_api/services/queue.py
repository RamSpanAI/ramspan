"""Leases, job results and stage transitions.

Dispatch order = oldest admission key first among compatible queued jobs. Completion order is free.
Promotion order is enforced separately in settlement.py.

Each champion carries its fixed score and baselines: a winner's from its own evaluation, otherwise from the
champion it was compared against, a restored stack's from before. Every worker takes them; only the tuned
baseline is measured, once, when the profile is set up. A challenger's evaluation is set against that score:
one reading, a second only when the first is close.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets
from datetime import datetime, timedelta
from typing import Any

from ramspan_chain.beacon import QUICKNET_PERIOD_S, DevBeacon, resolve_round, schedule_round
from ramspan_protocol.reservation import remaining_envelope
from ramspan_protocol.scoring import Reading, gain_against_later_champion
from ramspan_protocol.state import ACTIVE, S
from ramspan_protocol.weights import select_kings
from sqlalchemy import Connection, select, update

from ..store import audit
from ..store.db import new_id, now, tx
from ..store.schema import (
    artifacts,
    champion_pointer,
    champions,
    comparisons,
    jobs,
    reports,
    submissions,
    validators,
    workers,
)
from . import banks
from .context import AppContext, ServiceError
from .intake import _set_state, lock_submission

STAGE_LEASE = {
    "screen": "lease_screen_s",
    "full": "lease_full_s",
    "reproduce": "lease_reproduce_s",
    "calibration": "lease_full_s",
}
DEFAULT_START_MILLI_RPS = 500  # the tuned baseline's first search, before any score exists


def current_champion(conn: Connection, profile_id: str):
    v = conn.execute(
        select(champion_pointer.c.version).where(champion_pointer.c.profile_id == profile_id)
    ).scalar()
    if v is None:
        raise ServiceError("no_champion_record", "profile has no champion record", 500)
    return conn.execute(
        select(champions).where(champions.c.profile_id == profile_id, champions.c.version == v)
    ).first()


def king_queue(conn: Connection, profile_id: str) -> list:
    """King of the hill: the current champion and the kings it displaced, King #1 first."""
    current = current_champion(conn, profile_id)
    records = conn.execute(select(champions).where(champions.c.profile_id == profile_id)).all()
    return select_kings(records, current.version)


def _set_reserved(conn: Connection, ctx: AppContext, sub_id: str) -> None:
    sub = conn.execute(select(submissions).where(submissions.c.id == sub_id)).first()
    profile = ctx.profile_by_hash(conn, sub.rule_hash)
    conn.execute(
        update(submissions)
        .where(submissions.c.id == sub_id)
        .values(reserved_centi=remaining_envelope(S(sub.state), profile.envelope))
    )


def transition(conn: Connection, ctx: AppContext, sub_id: str, event: str, **values: Any) -> str:
    sub = lock_submission(conn, sub_id)
    new = _set_state(conn, sub_id, sub.state, event, **values)
    _set_reserved(conn, ctx, sub_id)
    return new


def champion_payload(conn: Connection, champ) -> dict:
    if champ.submission_id is None:
        return {"version": champ.version, "kind": "baseline", "artifact_sha256": None}
    return {"version": champ.version, "kind": "artifact", "artifact_sha256": champ.artifact_sha256}


def lease_next(ctx: AppContext, worker_id: str) -> dict | None:
    with tx(ctx.engine) as conn:
        w = conn.execute(select(workers).where(workers.c.id == worker_id).with_for_update()).first()
        if w is None or not w.enabled:
            raise ServiceError("unknown_worker", "worker is not registered or disabled", 403)
        release_abandoned(conn, ctx, worker_id)
        if not w.ready:
            return None
        profile = ctx.profile(conn, w.profile_id)
        champ = current_champion(conn, w.profile_id)
        stale_cal = w.calibrated_champion_version != champ.version or w.calibrated_at is None
        if stale_cal and champ.baselines:
            # every champion carries its baselines: a worker takes them and is ready at once
            give_baselines(conn, w.profile_id, champ.version, champ.baselines, worker_id=worker_id)
            stale_cal = False
        # only a champion without baselines, the tuned baseline when the profile is set up, is measured, once
        if stale_cal:
            job = conn.execute(
                select(jobs)
                .where(
                    jobs.c.stage == "calibration",
                    jobs.c.lease_worker == worker_id,
                    jobs.c.champion_version == champ.version,
                    jobs.c.status.in_(["queued", "leased"]),
                )
                .with_for_update()
            ).first()
            if job is None:
                jid = new_id("job")
                conn.execute(
                    jobs.insert().values(
                        id=jid,
                        profile_id=w.profile_id,
                        stage="calibration",
                        priority_block=0,
                        priority_index=0,
                        champion_version=champ.version,
                        rule_hash=profile.rule_hash(),
                        lease_worker=worker_id,
                    )
                )
                job = conn.execute(select(jobs).where(jobs.c.id == jid)).first()
            if job.status == "leased" and job.lease_expires_at and job.lease_expires_at > now():
                return None
            return _lease(conn, ctx, job, worker_id, profile, champ)
        q = (
            select(jobs)
            .where(
                jobs.c.status == "queued",
                jobs.c.profile_id == w.profile_id,
                jobs.c.stage.in_(["screen", "full", "reproduce"]),
            )
            .order_by(jobs.c.priority_block, jobs.c.priority_index)
            .with_for_update(skip_locked=True)
            .limit(20)
        )
        my_group = conn.execute(
            select(validators.c.independence_group).where(validators.c.hotkey == w.validator)
        ).scalar()
        for job in conn.execute(q).all():
            if job.stage == "reproduce":
                # a reproduction must come from a validator with no shared operator
                measured_by = {
                    g
                    for (g,) in conn.execute(
                        select(validators.c.independence_group)
                        .join(comparisons, comparisons.c.validator == validators.c.hotkey)
                        .where(comparisons.c.submission_id == job.submission_id)
                    ).all()
                }
                if my_group in measured_by:
                    continue
            if job.stage == "full":
                art = conn.execute(
                    select(artifacts.c.trusted_fixture)
                    .join(submissions, submissions.c.artifact_sha256 == artifacts.c.sha256)
                    .where(submissions.c.id == job.submission_id)
                ).scalar()
                if not art and not w.readiness.get("untrusted_code_isolation"):
                    continue
            return _lease(conn, ctx, job, worker_id, profile, champ)
        return None


def release_abandoned(conn: Connection, ctx: AppContext, worker_id: str) -> int:
    """A worker runs one job at a time, so a worker asking for work is no longer running any job it still
    holds: it restarted or lost the job. Each such job is released now as an infrastructure failure (requeued
    under the usual retry limit) instead of staying leased until its lease runs out, up to a day for a
    calibration, while the worker sits idle."""
    leased = conn.execute(
        select(jobs).where(jobs.c.status == "leased", jobs.c.lease_worker == worker_id).with_for_update()
    ).all()
    for job in leased:
        profile = ctx.profile_by_hash(conn, job.rule_hash)
        _infra_failure(conn, ctx, job, profile, "abandoned: the worker asked for new work while holding it")
    return len(leased)


def lease_started_at(job, profile) -> datetime | None:
    """When the job's lease began. ``_lease`` sets ``lease_expires_at`` to the lease time plus the stage's lease
    length and nothing extends it, so the start follows exactly from the job's own profile version. A job that
    was released (or never leased) has no lease and so no start."""
    field = STAGE_LEASE.get(job.stage)
    if job.lease_expires_at is None or field is None:
        return None
    return job.lease_expires_at - timedelta(seconds=getattr(profile.deadlines, field))


CALIBRATION_KEYS = (
    "capacity_milli_rps",
    "tight_capacity_milli_rps",
    "flag",
    "pctl",
    "answers",
    "under_load",
    "kv_tokens",
    "peak_gpu_mib",
    "simulated",
)


def calibration_record(result: dict) -> dict:
    """What a worker keeps from a calibration: the champion's fixed scores, baselines and answers."""
    return {k: result[k] for k in CALIBRATION_KEYS if k in result}


def give_baselines(
    conn: Connection, profile_id: str, version: int, record: dict | None, worker_id: str | None = None
) -> list[str]:
    """Workers of the profile (or one of them) take a champion's baselines as their own: nothing is measured.
    Without a record they are marked as not holding the champion's baselines."""
    q = update(workers).where(workers.c.profile_id == profile_id)
    if worker_id:
        q = q.where(workers.c.id == worker_id)
    if not record:
        conn.execute(q.values(calibrated_champion_version=None))
        return []
    taken = []
    for w in conn.execute(select(workers).where(workers.c.profile_id == profile_id)).all():
        if worker_id and w.id != worker_id:
            continue
        conn.execute(
            update(workers)
            .where(workers.c.id == w.id)
            .values(
                calibrated_champion_version=version,
                calibrated_at=now(),
                readiness={**(w.readiness or {}), "calibration": record},
            )
        )
        taken.append(w.id)
    return taken


def kept_baselines(conn: Connection, profile_id: str, version: int) -> dict | None:
    """A worker's kept record for a champion version, for a champion from before champions carried their own."""
    for w in conn.execute(
        select(workers)
        .where(workers.c.profile_id == profile_id, workers.c.calibrated_champion_version == version)
        .order_by(workers.c.calibrated_at.desc())
    ).all():
        rec = (w.readiness or {}).get("calibration") or {}
        if rec.get("capacity_milli_rps"):
            return dict(rec)
    return None


def champion_own_answers(conn: Connection, champ, profile, bank: dict | None) -> dict | None:
    """A crowned submission's answers to this period's offline questions, from its own evaluation under this
    profile: the same artifact answering the same questions with the same seed, so its calibration reuses
    them instead of asking 4,000 questions again. None for the baseline, after a bank rotation, or for an
    evaluation that did not keep them."""
    if not champ.submission_id or not (bank or {}).get("bank_id"):
        return None
    row = conn.execute(
        select(jobs.c.result)
        .where(
            jobs.c.submission_id == champ.submission_id,
            jobs.c.stage == "full",
            jobs.c.status == "done",
            jobs.c.rule_hash == profile.rule_hash(),
        )
        .order_by(jobs.c.updated_at.desc())
        .limit(1)
    ).first()
    own = ((row.result if row else None) or {}).get("candidate_answers") or {}
    if own.get("bank_id") != bank["bank_id"] or not own.get("offline"):
        return None
    return {"bank_id": own["bank_id"], "offline": own["offline"]}


def _pass_hash(job_pass: str) -> str:
    return hashlib.sha256(job_pass.encode()).hexdigest()


def _check_pass(job, job_pass: str | None) -> None:
    """A lease handed out with a one-job pass accepts progress and a result only with that pass. A lease from
    before passes existed carries none and is checked by its holder alone."""
    if job.lease_pass_hash is None:
        return
    if not job_pass or not hmac.compare_digest(_pass_hash(job_pass), job.lease_pass_hash):
        raise ServiceError("bad_job_pass", "this request does not carry the pass for this lease", 403)


def _lease(conn: Connection, ctx: AppContext, job, worker_id: str, profile, champ) -> dict:
    lease_s = getattr(profile.deadlines, STAGE_LEASE[job.stage])
    champion_version = champ.version
    job_pass = secrets.token_urlsafe(32)  # handed to this lease holder only; its progress and result carry it
    conn.execute(
        update(jobs)
        .where(jobs.c.id == job.id)
        .values(
            status="leased",
            lease_worker=worker_id,
            lease_pass_hash=_pass_hash(job_pass),
            # never extended: lease_started_at recovers the lease time from it
            lease_expires_at=now() + timedelta(seconds=lease_s),
            attempts=jobs.c.attempts + 1,
            champion_version=champion_version,
            updated_at=now(),
        )
    )
    payload: dict[str, Any] = {
        "job_id": job.id,
        "job_pass": job_pass,
        "stage": job.stage,
        "rule_hash": profile.rule_hash(),
        "lease_seconds": lease_s,
        "champion": champion_payload(conn, champ),
        "simulated": ctx.settings.simulated_chain,
        # the operator's question bank for the current period: the same questions for every job in it
        "bank": banks.bank_for_job(conn, ctx, profile),
    }
    w = conn.execute(select(workers).where(workers.c.id == worker_id)).first()
    # the champion's fixed score and its answers to the current bank, both kept per worker
    payload["calibration"] = w.readiness.get("calibration", {})
    if job.stage == "calibration":
        # search from the champion's known capacity (its winning measurement, or another worker's score), so
        # the grid brackets the real value instead of starting from an arbitrary rate
        payload["start_milli_rps"] = champ.capacity_milli_rps or DEFAULT_START_MILLI_RPS
        known = champion_own_answers(conn, champ, profile, payload["bank"])
        if known:
            payload["known_answers"] = known
        if champ.submission_id and champ.capacity_measured and champ.capacity_milli_rps:
            # a crowned champion's winning score is final: this worker measures only its other baselines
            payload["known_score_milli_rps"] = champ.capacity_milli_rps
    if job.submission_id:
        sub = conn.execute(select(submissions).where(submissions.c.id == job.submission_id)).first()
        payload.update(submission_id=sub.id, artifact_sha256=sub.artifact_sha256)
        event = {
            "screen": ("screen_start", S.ADMITTED),
            "full": ("eval_start", S.EVAL_QUEUED),
            "reproduce": ("reproduce_start", S.REPRODUCE_QUEUED),
        }[job.stage]
        if sub.state == event[1]:
            transition(conn, ctx, sub.id, event[0])
        payload["seed"] = f"{sub.id}:{job.stage}:{job.attempts + 1}:{champ.version}"
    if job.stage in ("full", "reproduce"):
        # promotion evidence: the reading's traffic also mixes in a beacon round nobody can know in advance
        chain = ctx.chain(conn)
        anchor = chain.finalized_head()
        beacon = DevBeacon()
        # a round far enough after the anchor that nobody can know it when the artifact and
        # its admission are frozen. The dev beacon computes any round on demand; a real relay only serves a
        # round once it exists, so a real deployment waits for it and resolve_round's fallback applies.
        scheduled = schedule_round(beacon, now(), timedelta(seconds=profile.deadlines.beacon_min_delay_s))
        cid = new_id("cmp")
        res = resolve_round(beacon, scheduled, cid)
        conn.execute(
            comparisons.insert().values(
                id=cid,
                submission_id=job.submission_id,
                job_id=job.id,
                champion_version=champion_version,
                rule_hash=profile.rule_hash(),
                validator=w.validator,
                worker=worker_id,
                anchor_block=anchor.number,
                beacon_round=res.used_round or scheduled,
                beacon_simulated=True,
                seed=res.seed,
                status="scheduled" if res.seed else "void",
                void_reason=res.void_reason,
            )
        )
        audit.append(
            conn,
            "controller",
            "comparison_scheduled",
            "comparison",
            cid,
            {"anchor_block": anchor.number, "beacon_round": res.used_round, "simulated_beacon": True},
        )
        second = resolve_round(beacon, _second_round(res.used_round or scheduled, profile), f"{cid}:reading1")
        payload.update(comparison_id=cid, seed=res.seed or payload["seed"], second_seed=second.seed)
    audit.append(conn, worker_id, "job_leased", "job", job.id, {"stage": job.stage})
    return payload


def _second_round(first_round: int, profile) -> int:
    """The beacon round a second reading uses: a fixed, published distance after the first reading's, so
    both are known in advance to be in the future and neither can be chosen."""
    return first_round + profile.deadlines.second_reading_delay_s // QUICKNET_PERIOD_S


def _store_report(
    conn: Connection, ctx: AppContext, job, worker_id: str, kind: str, body: dict, public: dict
) -> str:
    from ramspan_protocol.canonical import record_hash

    rid = new_id("rep")
    h = record_hash(body)
    conn.execute(
        reports.insert().values(
            id=rid,
            submission_id=job.submission_id,
            job_id=job.id,
            kind=kind,
            public_body=public,
            private_body=body,
            hash=h,
            signature=ctx.signer.sign("report", {"hash": h, "job_id": job.id}),
            signer=f"worker:{worker_id}",
            simulated=bool(body.get("simulated", True)),
        )
    )
    return rid


def _operator_failure(conn: Connection, ctx: AppContext, sub_id: str, reason: str) -> None:
    sub = lock_submission(conn, sub_id)
    if sub.state not in {s.value for s in ACTIVE}:
        return
    transition(
        conn,
        ctx,
        sub_id,
        "operator_failure",
        outcome_code="operator_failure",
        outcome_summary=reason,
    )
    conn.execute(
        update(jobs)
        .where(jobs.c.submission_id == sub_id, jobs.c.status.in_(["queued", "leased"]))
        .values(status="cancelled", updated_at=now())
    )
    audit.append(
        conn, "controller", "operator_failure", "submission", sub_id, {"reason": reason}, public=True
    )


# What a worker may say about a running stage. Anything else is dropped: progress is shown, never trusted.
PROGRESS_STEPS = {
    "screen_questions",
    "quality",
    "champion_answers",
    "reading",
    "memory",
    "short_request",
    "live_conversations",
    "soak",
    "champion_score",
    "champion_tight_score",
}
PROGRESS_FIELDS = {
    "done",
    "total",
    "reading",
    "run",
    "rate_milli_rps",
    "over_champion_ppm",
    "minutes",
    "window_s",
    "confirm",  # a bool, which is an int to isinstance: stored as true/false
    "confirm_index",  # which of the confirmation runs at this rate (1-based) ...
    "confirm_of",  # ... of how many
    "answers_reused",  # a calibration reuses the champion's answers from its own evaluation (kept for the job)
    "score_known",  # a calibration keeps the champion's winning score and measures only its baselines (kept)
}


def progress(ctx: AppContext, worker_id: str, job_id: str, event: dict, job_pass: str | None = None) -> dict:
    """Record where a leased stage is. Display only: no outcome or weight depends on it, so a lost or
    late event costs nothing and a stale one is simply overwritten by the next."""
    step = str(event.get("step", ""))
    if step not in PROGRESS_STEPS:
        raise ServiceError("bad_progress", f"unknown step {step!r}", 400)
    clean: dict = {"step": step}
    for k in PROGRESS_FIELDS:
        v = event.get(k)
        if isinstance(v, int):
            clean[k] = v
    with tx(ctx.engine) as conn:
        job = conn.execute(select(jobs).where(jobs.c.id == job_id)).first()
        if job is None:
            raise ServiceError("not_found", "job not found", 404)
        if job.status == "cancelled" and job.lease_worker == worker_id:
            # e.g. a calibration of a champion that was rolled back: the worker stops it instead of finishing
            raise ServiceError("job_cancelled", "this job was cancelled; stop it", 410)
        if job.status != "leased" or job.lease_worker != worker_id:
            raise ServiceError("not_lease_holder", "this worker does not hold the lease", 409)
        _check_pass(job, job_pass)
        # when the current step began, kept here rather than trusted from the worker; unknown (absent) for a
        # step that was already running before this was recorded
        prev = job.progress or {}
        at = now()
        if prev.get("step") == step:
            if prev.get("step_started_at"):
                clean["step_started_at"] = prev["step_started_at"]
        else:
            clean["step_started_at"] = at.isoformat()
        # said once, at the start of a calibration; true for the whole job
        for flag in ("answers_reused", "score_known"):
            if prev.get(flag) and flag not in clean:
                clean[flag] = prev[flag]
        # progress never touches updated_at: while a job is leased, updated_at is the moment it was leased
        conn.execute(update(jobs).where(jobs.c.id == job_id).values(progress=clean, progress_at=at))
    return {"job_id": job_id, "progress": clean}


def complete(ctx: AppContext, worker_id: str, job_id: str, result: dict, job_pass: str | None = None) -> dict:
    with tx(ctx.engine) as conn:
        job = conn.execute(select(jobs).where(jobs.c.id == job_id).with_for_update()).first()
        if job is None:
            raise ServiceError("not_found", "job not found", 404)
        if job.status in ("done", "failed", "void", "cancelled"):
            return {"job_id": job_id, "status": job.status, "idempotent": True}
        if job.status != "leased" or job.lease_worker != worker_id:
            raise ServiceError("not_lease_holder", "this worker does not hold the lease", 409)
        _check_pass(job, job_pass)
        if job.lease_expires_at and job.lease_expires_at < now():
            raise ServiceError("lease_expired", "lease expired; result discarded", 409)
        profile = ctx.profile_by_hash(conn, job.rule_hash)
        champ = current_champion(conn, job.profile_id)
        if result.get("infra_failure"):
            return _infra_failure(conn, ctx, job, profile, str(result["infra_failure"]))
        conn.execute(
            update(jobs)
            .where(jobs.c.id == job_id)
            .values(
                status="done",
                result=result,
                gpu_centi_used=int(result.get("gpu_centi", 0)),
                updated_at=now(),
                simulated=bool(result.get("simulated", True)),
            )
        )
        if job.stage == "calibration":
            w = conn.execute(select(workers).where(workers.c.id == worker_id)).first()
            readiness = dict(w.readiness)
            readiness["calibration"] = calibration_record(result)
            conn.execute(
                update(workers)
                .where(workers.c.id == worker_id)
                .values(
                    calibrated_champion_version=job.champion_version, calibrated_at=now(), readiness=readiness
                )
            )
            if result.get("capacity_milli_rps"):
                # the champion keeps the first measurement of its baselines; every other worker takes them
                conn.execute(
                    update(champions)
                    .where(
                        champions.c.profile_id == job.profile_id,
                        champions.c.version == job.champion_version,
                        champions.c.baselines.is_(None),
                    )
                    .values(baselines=readiness["calibration"])
                )
            if (
                champ.version == job.champion_version
                and not champ.capacity_measured
                and result["capacity_milli_rps"]
            ):
                # the first worker to measure a new champion replaces the estimate shown publicly
                conn.execute(
                    update(champions)
                    .where(champions.c.profile_id == job.profile_id, champions.c.version == champ.version)
                    .values(capacity_milli_rps=result["capacity_milli_rps"], capacity_measured=True)
                )
            audit.append(
                conn,
                worker_id,
                "calibrated",
                "worker",
                worker_id,
                {
                    "champion_version": job.champion_version,
                    "capacity_milli_rps": result["capacity_milli_rps"],
                },
            )
            return {"job_id": job_id, "status": "done"}
        sub = lock_submission(conn, job.submission_id)
        if job.stage == "screen":
            _store_screening_answers(conn, job, worker_id, result)
            _store_report(
                conn,
                ctx,
                job,
                worker_id,
                "screen",
                result,
                {"decisive_failure": result.get("decisive_failure"), "checks": result.get("checks", [])},
            )
            if result.get("decisive_failure"):
                transition(
                    conn,
                    ctx,
                    sub.id,
                    "screen_decisive_fail",
                    outcome_code=f"screen_{result['decisive_failure']}",
                    outcome_summary=result.get("explanation"),
                )
            else:
                transition(conn, ctx, sub.id, "screen_pass")
                conn.execute(
                    jobs.insert().values(
                        id=new_id("job"),
                        submission_id=sub.id,
                        profile_id=sub.profile_id,
                        stage="full",
                        priority_block=sub.admission_block,
                        priority_index=sub.admission_index,
                        rule_hash=sub.rule_hash,
                    )
                )
            audit.append(
                conn,
                worker_id,
                "screen_done",
                "submission",
                sub.id,
                {"decisive_failure": result.get("decisive_failure")},
                public=True,
            )
        elif job.stage == "full":
            _complete_evaluation(conn, ctx, job, sub, profile, champ, worker_id, result)
        elif job.stage == "reproduce":
            _complete_reproduction(conn, ctx, job, sub, profile, champ, worker_id, result)
        return {"job_id": job_id, "status": "done"}


def _public_full(result: dict) -> dict:
    keep = (
        "readings",
        "decision",
        "gates",
        "failed_gates",
        "gain_ppm",
        "winner",
        "summary",
        "p_ctl",
        "p_live",
        "soak",
        "band_attainment_reasons",
    )
    out = {k: result.get(k) for k in keep if k in result}
    q = result.get("quality", {})
    out["quality"] = {
        "passed": q.get("passed"),
        "reasons": q.get("reasons"),
        "accuracy_bp": q.get("accuracy_bp"),
    }
    me = result.get("memory_evidence")
    if me:
        out["memory_evidence"] = me
    return out


def promoted_gains_since(conn: Connection, profile_id: str, measured_version: int, current_version: int):
    """Gains of the champions crowned after ``measured_version``, oldest first, so a measured gain can be set
    against the current champion without measuring again. ``None`` if a rollback happened in between: a
    restored stack has no gain relative to the one it replaced, so that evaluation runs again."""
    rows = conn.execute(
        select(champions)
        .where(
            champions.c.profile_id == profile_id,
            champions.c.version > measured_version,
            champions.c.version <= current_version,
        )
        .order_by(champions.c.version)
    ).all()
    gains = []
    for r in rows:
        if (r.attribution or {}).get("restored_from_version") is not None or r.bound_gain_ppm is None:
            return None
        gains.append(r.bound_gain_ppm)
    return gains


def requeue_evaluation(conn: Connection, ctx: AppContext, sub, reason: str) -> None:
    """Evaluate again against the current champion, same admission key (after a rollback)."""
    conn.execute(
        update(jobs)
        .where(jobs.c.submission_id == sub.id, jobs.c.status.in_(["queued", "leased"]))
        .values(status="cancelled", updated_at=now())
    )
    transition(
        conn,
        ctx,
        sub.id,
        "requeue",
        compared_champion_version=None,
        ready_since=None,
        outcome_code=None,
        outcome_summary=None,
    )
    conn.execute(
        jobs.insert().values(
            id=new_id("job"),
            submission_id=sub.id,
            profile_id=sub.profile_id,
            stage="full",
            priority_block=sub.admission_block,
            priority_index=sub.admission_index,
            rule_hash=sub.rule_hash,
        )
    )
    audit.append(
        conn,
        "controller",
        "evaluation_requeued",
        "submission",
        sub.id,
        {"reason": reason, "priority": "kept"},
        public=True,
    )


def _record_readings(conn: Connection, job, readings: list[dict], cmp_id: str | None, profile) -> None:
    cmp_row = conn.execute(select(comparisons).where(comparisons.c.id == cmp_id)).first() if cmp_id else None
    if cmp_row is None or cmp_row.job_id != job.id or cmp_row.status != "scheduled":
        raise ServiceError("bad_comparison", "result does not match the scheduled measurement", 409)
    for n, r in enumerate(readings):
        values = dict(
            status="measured",
            challenger_milli_rps=int(r["challenger_milli_rps"]),
            champion_milli_rps=int(r["champion_milli_rps"]),
        )
        if n == 0:
            conn.execute(update(comparisons).where(comparisons.c.id == cmp_row.id).values(**values))
        else:
            conn.execute(
                comparisons.insert().values(
                    id=new_id("cmp"),
                    submission_id=cmp_row.submission_id,
                    job_id=job.id,
                    champion_version=cmp_row.champion_version,
                    rule_hash=cmp_row.rule_hash,
                    validator=cmp_row.validator,
                    worker=cmp_row.worker,
                    anchor_block=cmp_row.anchor_block,
                    beacon_round=_second_round(cmp_row.beacon_round, profile),
                    beacon_simulated=cmp_row.beacon_simulated,
                    seed=resolve_round(
                        DevBeacon(), _second_round(cmp_row.beacon_round, profile), f"{cmp_row.id}:reading1"
                    ).seed,
                    **values,
                )
            )
    if not readings:
        conn.execute(
            update(comparisons)
            .where(comparisons.c.id == cmp_row.id)
            .values(status="void", void_reason="no capacity reading was recorded")
        )


def _win(conn: Connection, ctx: AppContext, sub, profile, champ, gain_ppm: int, via: str) -> None:
    """A challenger cleared the rule and passed every check: it is ready for promotion, which follows
    automatically in admission order (settlement.py)."""
    common = dict(
        bound_gain_ppm=gain_ppm,
        compared_champion_version=champ.version,
        compared_rule_hash=profile.rule_hash(),
    )
    if via == "evaluation" and profile.deployment.reproduce_winners:
        transition(conn, ctx, sub.id, "eval_win_reproduce", **common)
        conn.execute(
            jobs.insert().values(
                id=new_id("job"),
                submission_id=sub.id,
                profile_id=sub.profile_id,
                stage="reproduce",
                priority_block=sub.admission_block,
                priority_index=sub.admission_index,
                rule_hash=sub.rule_hash,
            )
        )
        return
    _ready(conn, ctx, sub.id, "eval_win" if via == "evaluation" else "reproduce_pass", **common)


def _ready(conn: Connection, ctx: AppContext, sub_id: str, event: str, **values: Any) -> None:
    """Ready for promotion: settlement promotes it on a later tick once every earlier admission has settled and
    its hotkey is registered."""
    transition(conn, ctx, sub_id, event, ready_since=now(), outcome_code=None, outcome_summary=None, **values)
    audit.append(
        conn,
        "controller",
        "cleared_for_promotion",
        "submission",
        sub_id,
        {"gain_ppm": values.get("bound_gain_ppm")},
        public=True,
    )


# Outcomes of a check the challenger failed. Such a result keeps its outcome unless its score is set again
# before its settle window ends.
CHECK_FAILURES = frozenset({"quality_failed", "winner_check_failed"})


def _loss_code(result: dict) -> str:
    failed = result.get("failed_gates") or []
    if "offline_quality" in failed:
        return "quality_failed"
    if (result.get("decision") or {}).get("outcome") == "win":
        return "winner_check_failed"
    return "margin_not_cleared"


def _settle(conn: Connection, ctx: AppContext, sub, result: dict, gain: int | None, **measured: Any) -> None:
    """With a settle window, every finished evaluation, winner or not, settles first. finish_settled makes it
    final when the window ends, from the score stored then. Its gain and outcome stay unpublished meanwhile."""
    winner = bool(result.get("winner"))
    transition(
        conn,
        ctx,
        sub.id,
        "eval_settle",
        bound_gain_ppm=gain,
        outcome_code=None if winner else _loss_code(result),
        outcome_summary=None if winner else (result.get("summary") or "did not clear the rule")[:500],
        **measured,
    )


def finish_settled(ctx: AppContext) -> int:
    """Make final every settling result whose window has passed."""
    cutoff = now() - timedelta(seconds=ctx.settings.settle_s)
    with tx(ctx.engine) as conn:
        due = (
            conn.execute(
                select(submissions.c.id)
                .where(submissions.c.state == S.SETTLING.value, submissions.c.updated_at < cutoff)
                .order_by(submissions.c.admission_block, submissions.c.admission_index)
            )
            .scalars()
            .all()
        )
        for sub_id in due:
            _finish_settling(conn, ctx, sub_id)
    return len(due)


def _evaluated_gain(conn: Connection, sub_id: str) -> int | None:
    """The gain the submission's latest evaluation reported."""
    result = conn.execute(
        select(jobs.c.result)
        .where(jobs.c.submission_id == sub_id, jobs.c.stage == "full", jobs.c.status == "done")
        .order_by(jobs.c.updated_at.desc())
        .limit(1)
    ).scalar()
    return (result or {}).get("gain_ppm")


def _finish_settling(conn: Connection, ctx: AppContext, sub_id: str) -> None:
    """Decide a settled result from the score stored now, read under the row lock: if it clears the replacement
    rule against the current champion it is ready for promotion; otherwise it is final, not promoted. A result
    that failed a check keeps its outcome unless its score was set again during the window."""
    sub = lock_submission(conn, sub_id)
    if sub.state != S.SETTLING.value:
        return
    profile = ctx.profile(conn, sub.profile_id)
    champ = current_champion(conn, sub.profile_id)
    delta = profile.replacement.delta_ppm
    stored = sub.bound_gain_ppm
    failed_check = sub.outcome_code in CHECK_FAILURES and stored == _evaluated_gain(conn, sub.id)
    if failed_check or stored is None or stored <= delta:
        _settle_lose(conn, ctx, sub, stored, delta)
        return
    gain = stored
    if sub.compared_champion_version != champ.version or sub.compared_rule_hash != profile.rule_hash():
        # another champion was crowned while it settled: set the score against it, without measuring again
        gains = (
            promoted_gains_since(conn, sub.profile_id, sub.compared_champion_version, champ.version)
            if sub.compared_champion_version is not None and sub.compared_rule_hash == profile.rule_hash()
            else None
        )
        if gains is None:
            requeue_evaluation(conn, ctx, sub, "the champion was rolled back or the rules changed meanwhile")
            return
        gain = gain_against_later_champion(stored, gains)
        if gain <= delta:
            _final(
                conn,
                ctx,
                sub,
                "champion_changed",
                f"A new champion (version {champ.version}) was crowned first. Over it the gain is "
                f"{gain / 1e4:.1f}%, which does not exceed the {delta / 1e4:.0f}% margin. Nothing was measured "
                "again.",
                bound_gain_ppm=gain,
                compared_champion_version=champ.version,
            )
            return
    _ready(
        conn,
        ctx,
        sub.id,
        "settle_win",
        bound_gain_ppm=gain,
        compared_champion_version=champ.version,
        compared_rule_hash=profile.rule_hash(),
    )


def _settle_lose(conn: Connection, ctx: AppContext, sub, stored: int | None, delta: int) -> None:
    """Final, not promoted. The evaluation's outcome stands when the score is the one it reported; otherwise
    the outcome states the score the result was decided on."""
    if sub.outcome_code is not None and stored == _evaluated_gain(conn, sub.id):
        _final(conn, ctx, sub, sub.outcome_code, sub.outcome_summary or "")
        return
    if stored is None or stored <= -1_000_000:
        summary = "Not a winner: the reading stayed below the champion's score."
    else:
        summary = (
            f"Not a winner: a gain of {stored / 1e4:.2f}% over the champion's score does not exceed the "
            f"{delta / 1e4:.0f}% margin."
        )
    _final(conn, ctx, sub, "margin_not_cleared", summary)


def _final(conn: Connection, ctx: AppContext, sub, code: str, summary: str, **values: Any) -> None:
    _lose(conn, ctx, sub, "settle_lose", code, summary, **values)
    audit.append(conn, "controller", "result_final", "submission", sub.id, {"outcome": code}, public=True)


def _lose(conn: Connection, ctx: AppContext, sub, event: str, code: str, summary: str, **values) -> None:
    transition(
        conn,
        ctx,
        sub.id,
        event,
        outcome_code=code,
        outcome_summary=summary[:500],
        **values,
    )


def _store_answers(conn: Connection, job, worker_id: str, result: dict) -> None:
    """The first evaluation after a bank rotates has the champion answer the new bank; keep those answers
    with the worker's fixed score so later evaluations in the period do not ask the champion again."""
    answers = result.get("champion_answers")
    if not answers:
        return
    w = conn.execute(select(workers).where(workers.c.id == worker_id).with_for_update()).first()
    if w is None or w.calibrated_champion_version != job.champion_version:
        return
    readiness = dict(w.readiness)
    readiness["calibration"] = {**readiness.get("calibration", {}), "answers": answers}
    conn.execute(update(workers).where(workers.c.id == worker_id).values(readiness=readiness))
    champ = conn.execute(
        select(champions).where(
            champions.c.profile_id == job.profile_id, champions.c.version == job.champion_version
        )
    ).first()
    if champ is not None and champ.baselines:
        conn.execute(
            update(champions)
            .where(champions.c.profile_id == job.profile_id, champions.c.version == job.champion_version)
            .values(baselines={**champ.baselines, "answers": answers})
        )


def _store_screening_answers(conn: Connection, job, worker_id: str, result: dict) -> None:
    """The first screening in a question-bank period has the champion answer the period's screening questions;
    keep those answers with the worker's calibration so later screenings in the period do not ask again."""
    answers = result.get("champion_screening_answers")
    if not answers:
        return
    w = conn.execute(select(workers).where(workers.c.id == worker_id).with_for_update()).first()
    if w is None or w.calibrated_champion_version != job.champion_version:
        return
    readiness = dict(w.readiness)
    readiness["calibration"] = {**readiness.get("calibration", {}), "screening_answers": answers}
    conn.execute(update(workers).where(workers.c.id == worker_id).values(readiness=readiness))


def _store_paired(conn: Connection, job, worker_id: str, result: dict) -> None:
    """Reading rule 2.0: the first evaluation in a question-bank period has the champion run the period's paired
    schedules; keep those runs with the worker's calibration so later evaluations in the period reuse them."""
    found = {k: result[f"champion_{k}"] for k in ("paired", "paired_tight") if result.get(f"champion_{k}")}
    if not found:
        return
    w = conn.execute(select(workers).where(workers.c.id == worker_id).with_for_update()).first()
    if w is None or w.calibrated_champion_version != job.champion_version:
        return
    readiness = dict(w.readiness)
    readiness["calibration"] = {**readiness.get("calibration", {}), **found}
    conn.execute(update(workers).where(workers.c.id == worker_id).values(readiness=readiness))


def _complete_evaluation(
    conn: Connection, ctx: AppContext, job, sub, profile, champ, worker_id: str, result: dict
) -> None:
    readings = result.get("readings") or []
    _record_readings(conn, job, readings, result.get("comparison_id"), profile)
    _store_answers(conn, job, worker_id, result)
    _store_paired(conn, job, worker_id, result)
    _store_report(conn, ctx, job, worker_id, "full", result, _public_full(result))
    first = readings[0] if readings else None
    first_gain = (
        Reading("", 0, int(first["challenger_milli_rps"]), int(first["champion_milli_rps"]), "").gain_ppm()
        if first and first["champion_milli_rps"]
        else None
    )
    gain = result.get("gain_ppm")
    measured = dict(
        first_gain_ppm=first_gain,
        compared_champion_version=job.champion_version,
        compared_rule_hash=profile.rule_hash(),
    )
    # with a settle window every finished evaluation settles first; only a winner that another evaluation group
    # must reproduce goes straight on to its reproduction
    settle = ctx.settings.settle_s > 0 and not (result.get("winner") and profile.deployment.reproduce_winners)
    audit.append(
        conn,
        worker_id,
        "evaluation_done",
        "submission",
        sub.id,
        # with a settle window the result is published when it is final
        {"readings": len(readings)}
        if settle
        else {"winner": bool(result.get("winner")), "gain_ppm": gain, "readings": len(readings)},
        public=True,
    )
    if settle:
        _settle(conn, ctx, sub, result, gain, **measured)
        return
    if not result.get("winner"):
        _lose(
            conn,
            ctx,
            sub,
            "eval_lose",
            _loss_code(result),
            result.get("summary") or "did not clear the rule",
            bound_gain_ppm=gain,
            **measured,
        )
        return
    if job.champion_version != champ.version:
        # another challenger was crowned while this one was being measured
        gains = promoted_gains_since(conn, sub.profile_id, job.champion_version, champ.version)
        if gains is None:
            requeue_evaluation(conn, ctx, sub, "the champion was rolled back during this evaluation")
            return
        gain = gain_against_later_champion(gain, gains)
        if gain <= profile.replacement.delta_ppm:
            _lose(
                conn,
                ctx,
                sub,
                "eval_lose",
                "champion_changed",
                f"A new champion (version {champ.version}) was crowned first. Over it the gain is "
                f"{gain / 1e4:.1f}%, which does not exceed the {profile.replacement.delta_ppm / 1e4:.0f}% margin.",
                bound_gain_ppm=gain,
                **measured,
            )
            return
    conn.execute(update(submissions).where(submissions.c.id == sub.id).values(first_gain_ppm=first_gain))
    _win(conn, ctx, sub, profile, champ, gain, "evaluation")


def _complete_reproduction(
    conn: Connection, ctx: AppContext, job, sub, profile, champ, worker_id: str, result: dict
) -> None:
    readings = result.get("readings") or []
    _record_readings(conn, job, readings, result.get("comparison_id"), profile)
    _store_report(
        conn,
        ctx,
        job,
        worker_id,
        "reproduce",
        result,
        {k: result.get(k) for k in ("readings", "gain_ppm", "passed")},
    )
    gain = int(result.get("gain_ppm") or -1_000_000)
    if job.champion_version != champ.version:
        gains = promoted_gains_since(conn, sub.profile_id, job.champion_version, champ.version)
        if gains is None:
            requeue_evaluation(conn, ctx, sub, "the champion was rolled back during reproduction")
            return
        gain = gain_against_later_champion(gain, gains)
    if gain > profile.replacement.delta_ppm:
        _win(conn, ctx, sub, profile, champ, min(gain, sub.bound_gain_ppm or gain), "reproduction")
    else:
        _lose(
            conn,
            ctx,
            sub,
            "reproduce_fail",
            "not_reproduced",
            f"A worker of the second evaluation group measured {gain / 1e4:.1f}% over the champion's score, which does not "
            f"exceed the {profile.replacement.delta_ppm / 1e4:.0f}% margin.",
        )


def _infra_failure(conn: Connection, ctx: AppContext, job, profile, reason: str) -> dict:
    if job.attempts <= profile.deadlines.max_lease_retries:
        conn.execute(
            update(jobs)
            .where(jobs.c.id == job.id)
            .values(
                status="queued",
                lease_worker=None if job.stage != "calibration" else job.lease_worker,
                lease_expires_at=None,
                updated_at=now(),
            )
        )
        if job.submission_id:
            sub = lock_submission(conn, job.submission_id)
            if sub.state in (S.SCREENING, S.EVALUATING, S.REPRODUCING):
                transition(conn, ctx, sub.id, "lease_expired")
        conn.execute(
            update(comparisons)
            .where(comparisons.c.job_id == job.id, comparisons.c.status == "scheduled")
            .values(status="void", void_reason=f"infrastructure: {reason}")
        )
        audit.append(
            conn, "controller", "job_requeued", "job", job.id, {"reason": reason, "priority_kept": True}
        )
        return {"job_id": job.id, "status": "requeued"}
    conn.execute(update(jobs).where(jobs.c.id == job.id).values(status="failed", updated_at=now()))
    conn.execute(
        update(comparisons)
        .where(comparisons.c.job_id == job.id, comparisons.c.status == "scheduled")
        .values(status="void", void_reason=f"infrastructure: {reason}")
    )
    if job.submission_id:
        _operator_failure(conn, ctx, job.submission_id, f"repeated infrastructure failure: {reason}")
    return {"job_id": job.id, "status": "failed"}


def expire_leases(conn: Connection, ctx: AppContext) -> int:
    n = 0
    for job in conn.execute(
        select(jobs)
        .where(jobs.c.status == "leased", jobs.c.lease_expires_at < now())
        .with_for_update(skip_locked=True)
    ).all():
        profile = ctx.profile_by_hash(conn, job.rule_hash)
        _infra_failure(conn, ctx, job, profile, "lease expired")
        n += 1
    return n

"""A remote GPU worker keeps no lasting key. The operator's worker door identifies it, and each lease carries a
one-job pass that the job's progress and result must show; the pass ends with the lease."""

from __future__ import annotations

import hashlib

import pytest
from fastapi.testclient import TestClient
from ramspan_api.main import create_app
from ramspan_api.store.db import tx
from ramspan_api.store.schema import jobs
from sqlalchemy import select

from .helpers import admit_submission, bring_workers_online, make_ctx, submit_fixture

pytestmark = pytest.mark.db

SECRET = "worker-door-secret-for-tests"
STEP = {"event": {"step": "quality", "done": 1, "total": 4000}}


@pytest.fixture
def door(tmp_path, monkeypatch):
    key = tmp_path / "worker-door.key"
    key.write_text(SECRET + "\n")
    monkeypatch.setenv("RAMSPAN_WORKER_DOOR_KEY_FILE", str(key))
    ctx = make_ctx(tmp_path)
    return TestClient(create_app(ctx)), ctx


def _door(worker: str = "w-op-1", secret: str = SECRET) -> dict:
    return {"x-ramspan-door": secret, "x-ramspan-worker": worker}


def _lease(client: TestClient, ctx) -> dict:
    bring_workers_online(ctx, ("w-op-1",))
    sub = submit_fixture(ctx, "miner-ada", "fragmentation-aware-allocator")
    admit_submission(ctx, sub["submission_id"], "miner-ada")
    r = client.post("/v1/worker/lease", json={}, headers=_door())
    assert r.status_code == 200, r.text
    job = r.json()["job"]
    assert job and job["job_pass"]
    return job


def test_the_door_identifies_a_worker_that_signs_nothing(door):
    client, _ = door
    r = client.post("/v1/worker/heartbeat", json={"readiness": {}}, headers=_door())
    assert r.status_code == 200, r.text


def test_a_wrong_door_secret_is_refused(door):
    client, _ = door
    r = client.post("/v1/worker/heartbeat", json={"readiness": {}}, headers=_door(secret="guessed"))
    assert r.status_code == 401 and r.json()["error"]["code"] == "bad_door"


def test_the_door_names_only_registered_workers(door):
    client, _ = door
    r = client.post("/v1/worker/heartbeat", json={"readiness": {}}, headers=_door(worker="w-nobody"))
    assert r.status_code == 403


def test_without_a_configured_door_the_header_identifies_nobody(tmp_path, monkeypatch):
    monkeypatch.delenv("RAMSPAN_WORKER_DOOR_KEY_FILE", raising=False)
    client = TestClient(create_app(make_ctx(tmp_path)))
    r = client.post("/v1/worker/heartbeat", json={"readiness": {}}, headers=_door())
    assert r.status_code == 401


def test_only_the_pass_hash_is_stored(door):
    client, ctx = door
    job = _lease(client, ctx)
    with tx(ctx.engine) as conn:
        stored = conn.execute(select(jobs.c.lease_pass_hash).where(jobs.c.id == job["job_id"])).scalar()
    assert stored == hashlib.sha256(job["job_pass"].encode()).hexdigest() != job["job_pass"]


def test_progress_needs_the_lease_pass(door):
    client, ctx = door
    job = _lease(client, ctx)
    path = f"/v1/worker/jobs/{job['job_id']}/progress"
    assert client.post(path, json=STEP, headers=_door()).status_code == 403
    wrong = {**_door(), "x-ramspan-job-pass": "not-the-pass"}
    assert client.post(path, json=STEP, headers=wrong).status_code == 403
    right = {**_door(), "x-ramspan-job-pass": job["job_pass"]}
    assert client.post(path, json=STEP, headers=right).status_code == 200


def test_a_result_without_the_lease_pass_is_refused(door):
    client, ctx = door
    job = _lease(client, ctx)
    path = f"/v1/worker/jobs/{job['job_id']}/complete"
    r = client.post(path, json={"result": {"infra_failure": "test"}}, headers=_door())
    assert r.status_code == 403 and r.json()["error"]["code"] == "bad_job_pass"
    right = {**_door(), "x-ramspan-job-pass": job["job_pass"]}
    assert client.post(path, json={"result": {"infra_failure": "test"}}, headers=right).status_code == 200


def test_a_new_lease_gets_a_new_pass(door):
    client, ctx = door
    first = _lease(client, ctx)
    right = {**_door(), "x-ramspan-job-pass": first["job_pass"]}
    client.post(
        f"/v1/worker/jobs/{first['job_id']}/complete", json={"result": {"infra_failure": "x"}}, headers=right
    )
    again = client.post("/v1/worker/lease", json={}, headers=_door()).json()["job"]
    assert again and again["job_pass"] != first["job_pass"]
    old = {**_door(), "x-ramspan-job-pass": first["job_pass"]}
    assert (
        client.post(f"/v1/worker/jobs/{again['job_id']}/progress", json=STEP, headers=old).status_code == 403
    )

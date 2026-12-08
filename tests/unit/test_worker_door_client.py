"""A remote GPU worker behind the worker door sends unsigned requests, and a job's progress and result carry the
one-job pass from that job's lease."""

from __future__ import annotations

import httpx
from ramspan_worker.main import WorkerClient, deliver
from substrateinterface import Keypair


class _Http:
    def __init__(self) -> None:
        self.sent: list[dict] = []

    def post(self, url, content, headers):
        self.sent.append(headers)
        return httpx.Response(200, json={"ok": True}, request=httpx.Request("POST", url))


def _client(keypair=None) -> tuple[WorkerClient, _Http]:
    c = WorkerClient("http://127.0.0.1:8787", "w-h100-1", keypair, "test")
    c.http = _Http()
    return c, c.http


def test_a_door_worker_sends_unsigned_requests():
    c, http = _client()
    c.post("/v1/worker/heartbeat", {"readiness": {}})
    sent = http.sent[0]
    assert sent["x-ramspan-worker"] == "w-h100-1"
    assert "x-ramspan-signature" not in sent and "x-ramspan-timestamp" not in sent


def test_a_signing_worker_still_signs():
    c, http = _client(Keypair.create_from_uri("//Alice"))
    c.post("/v1/worker/heartbeat", {"readiness": {}})
    assert http.sent[0]["x-ramspan-signature"].startswith("0x")


def test_a_jobs_progress_and_result_carry_its_pass():
    c, http = _client()
    c.post("/v1/worker/jobs/j1/progress", {"event": {}}, job_pass="pass-1")
    deliver(c, "/v1/worker/jobs/j1/complete", {"result": {}}, job_pass="pass-1")
    c.post("/v1/worker/heartbeat", {"readiness": {}})
    assert [h.get("x-ramspan-job-pass") for h in http.sent] == ["pass-1", "pass-1", None]

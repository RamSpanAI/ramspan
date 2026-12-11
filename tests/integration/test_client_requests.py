"""Profile requests through the client door: the form's options, sending a setup, the match with a live profile
and its results, editing and withdrawing, and the deployment steps once a request is accepted."""

from __future__ import annotations

import copy

import pytest
from ramspan_api.store.db import tx
from ramspan_api.store.schema import profile_request_events, profile_requests
from sqlalchemy import select, update

from .client_helpers import OTHER_SETUP, SETUP, err, move_request, sign_up

pytestmark = pytest.mark.db


def send(portal, headers, setup=SETUP, notes=None):
    body = {"setup": setup} if notes is None else {"setup": setup, "notes": notes}
    r = portal.post("/v1/client/requests", json=body, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()["request"]


def get(portal, headers, rid) -> dict:
    r = portal.get(f"/v1/client/requests/{rid}", headers=headers)
    assert r.status_code == 200, r.text
    return r.json()["request"]


def test_options_list_the_choices_and_the_live_profile(portal):
    o = portal.get("/v1/client/options").json()  # no session needed
    assert [g["id"] for g in o["gpus"]][:2] == ["h100_sxm", "h100_pcie"] and o["gpus"][-1]["id"] == "other"
    assert {"id": "h100_nvl", "label": "H100 NVL 94GB", "memory_gb": 94} in o["gpus"]
    assert [q["id"] for q in o["quantizations"]] == ["bf16", "fp8", "int8", "int4", "other"]
    assert [e["id"] for e in o["engines"]] == ["vllm", "sglang", "tensorrt_llm", "tgi", "other"]
    assert [w["id"] for w in o["workloads"]] == ["chat", "rag", "agents", "code", "batch", "other"]
    assert all(w["hint"] for w in o["workloads"] + o["priorities"])
    assert o["priorities"][0]["id"] == "more_requests"
    (live,) = o["open_profiles"]
    assert live["profile_id"] == "ramspan-p1-h100pcie-qwen38-27b-fp8"
    assert (live["baseline_rps"], live["champion_rps"], live["gain_pct"]) == (0.394, 0.43, 9.1)
    assert live["champion_version"] == 1 and live["champion_since"].endswith("Z")
    assert live["hardware"] == "NVIDIA H100 PCIe 80GB" and live["engine"] == "vLLM v0.34.0"
    assert live["model"] == "Qwen/Qwen3.8-27B-FP8" and live["submissions_total"] == 0
    assert live["match"] == {"gpu": "h100_pcie", "model": "Qwen/Qwen3.8-27B-FP8", "engine": "vllm"}


def test_a_matching_setup_shows_the_live_profile_at_once(portal):
    headers, _ = sign_up(portal)
    req = send(portal, headers, notes="  Mostly chat traffic in Europe.  ")
    assert req["id"].startswith("req_")
    assert (req["status"], req["status_label"]) == ("submitted", "Received")
    assert req["status_note"] == "We have your request and will review it shortly."
    assert req["title"] == "8 × H100 PCIe · Qwen/Qwen3.8-27B-FP8 · vLLM 0.34.0"
    assert req["matched"] is True and req["notes"] == "Mostly chat traffic in Europe."
    assert req["profile"]["gain_pct"] == 9.1
    assert req["deploy"] is None  # steps come once the request is accepted
    assert req["can_edit"] and req["can_withdraw"]
    assert req["setup"]["gpu"] == {"model": "h100_pcie", "other": None, "count": 8}
    assert req["setup"]["traffic"]["workloads"] == ["chat", "rag"]
    (event,) = req["events"]
    assert event | {"at": None} == {
        "at": None,
        "status": "submitted",
        "status_label": "Received",
        "actor_kind": "client",
        "actor_name": "Ada Lovelace",
        "message": None,
    }


def test_another_setup_waits_for_its_own_profile(portal):
    headers, _ = sign_up(portal)
    req = send(portal, headers, OTHER_SETUP)
    assert req["matched"] is False and req["profile"] is None
    assert req["title"] == "16 × H200 · Qwen/Qwen3.8-27B-FP8 · SGLang 0.5.2"


@pytest.mark.parametrize(
    ("path", "value", "field"),
    [
        (("gpu", "count"), 0, "setup.gpu.count"),
        (("gpu", "model"), "tpu-v5", "setup.gpu.model"),
        (("engine", "name"), "llama.cpp", "setup.engine.name"),
        (("traffic", "workloads"), [], "setup.traffic.workloads"),
        (("traffic", "prompt_tokens"), 2_000_000, "setup.traffic.prompt_tokens"),
        (("goals", "priority"), "cheapest", "setup.goals.priority"),
        (("goals", "target_gain_pct"), 4, "setup.goals.target_gain_pct"),
        (("goals", "target_gain_pct"), 301, "setup.goals.target_gain_pct"),
        (("goals", "target_gain_pct"), 12.5, "setup.goals.target_gain_pct"),
        (("model", "name"), "Q", "setup.model.name"),
    ],
)
def test_the_form_names_the_field_to_correct(portal, path, value, field):
    headers, _ = sign_up(portal)
    setup = copy.deepcopy(SETUP)
    setup[path[0]][path[1]] = value
    body = err(
        portal.post("/v1/client/requests", json={"setup": setup}, headers=headers), 422, "invalid_input"
    )
    assert [f["field"] for f in body["fields"]] == [field]


def test_the_target_improvement_is_optional(portal):
    headers, _ = sign_up(portal)
    older = send(portal, headers)  # a setup without a target stays valid
    assert older["setup"]["goals"]["target_gain_pct"] is None and older["agreed_target"] is None
    aiming = copy.deepcopy(SETUP)
    aiming["goals"]["target_gain_pct"] = 25
    req = send(portal, headers, aiming)
    assert req["setup"]["goals"] == {
        "priority": "more_requests",
        "ttft_ms": 800,
        "tokens_per_s": 30,
        "target_gain_pct": 25,
    }
    assert req["agreed_target"] is None


def agree(ctx, rid: str, pct: int) -> None:
    """The target agreed with the client, as the team records it on the request."""
    agreed = {"gain_pct": pct, "at": "2026-12-11T10:00:00Z", "by": "Sam Super"}
    with tx(ctx.engine) as conn:
        setup = conn.execute(select(profile_requests.c.setup).where(profile_requests.c.id == rid)).scalar()
        conn.execute(
            update(profile_requests)
            .where(profile_requests.c.id == rid)
            .values(setup=setup | {"agreed_target": agreed})
        )


def test_the_agreed_target_shows_and_stays_through_the_clients_edits(portal, portal_ctx):
    headers, _ = sign_up(portal)
    aiming = copy.deepcopy(SETUP)
    aiming["goals"]["target_gain_pct"] = 30
    # a client can't set the agreed target itself
    req = send(portal, headers, aiming | {"agreed_target": {"gain_pct": 300}})
    assert req["agreed_target"] is None and "agreed_target" not in req["setup"]

    agree(portal_ctx, req["id"], 25)
    got = get(portal, headers, req["id"])
    assert got["agreed_target"] == {"gain_pct": 25, "at": "2026-12-11T10:00:00Z"}
    assert "agreed_target" not in got["setup"] and got["setup"]["goals"]["target_gain_pct"] == 30

    aiming["goals"]["target_gain_pct"] = 40
    r = portal.post(f"/v1/client/requests/{req['id']}", json={"setup": aiming}, headers=headers)
    edited = r.json()["request"]
    assert edited["setup"]["goals"]["target_gain_pct"] == 40
    assert edited["agreed_target"] == {"gain_pct": 25, "at": "2026-12-11T10:00:00Z"}
    with tx(portal_ctx.engine) as conn:
        stored = conn.execute(
            select(profile_requests.c.setup).where(profile_requests.c.id == req["id"])
        ).scalar()
    assert stored["agreed_target"]["by"] == "Sam Super"


def test_requests_need_a_session(portal):
    err(portal.post("/v1/client/requests", json={"setup": SETUP}), 401, "signed_out")
    err(portal.get("/v1/client/requests"), 401, "signed_out")


def test_the_list_holds_the_clients_own_requests_newest_first(portal):
    ada, _ = sign_up(portal)
    grace, _ = sign_up(portal, email="grace@example.com")
    first = send(portal, ada)
    second = send(portal, ada, OTHER_SETUP)
    theirs = send(portal, grace)
    listed = portal.get("/v1/client/requests", headers=ada).json()["requests"]
    assert [r["id"] for r in listed] == [second["id"], first["id"]]
    assert set(listed[0]) == {"id", "status", "status_label", "title", "matched", "created_at", "updated_at"}
    err(portal.get(f"/v1/client/requests/{theirs['id']}", headers=ada), 404, "not_found")
    err(
        portal.post(f"/v1/client/requests/{theirs['id']}", json={"notes": "x"}, headers=ada), 404, "not_found"
    )
    err(portal.post(f"/v1/client/requests/{theirs['id']}/withdraw", headers=ada), 404, "not_found")
    err(portal.get("/v1/client/requests/req_unknown", headers=ada), 404, "not_found")


def test_edit_while_received_or_in_review(portal, portal_ctx):
    headers, _ = sign_up(portal)
    req = send(portal, headers, OTHER_SETUP)
    r = portal.post(f"/v1/client/requests/{req['id']}", json={"setup": SETUP}, headers=headers)
    assert r.status_code == 200, r.text
    edited = r.json()["request"]
    assert edited["matched"] is True and edited["profile"] is not None  # the match follows the setup
    assert edited["setup"]["gpu"]["model"] == "h100_pcie"
    assert [e["status"] for e in edited["events"]] == ["submitted", "submitted"]
    assert edited["events"][-1]["actor_kind"] == "client" and edited["events"][-1]["message"] is None

    move_request(portal_ctx, req["id"], "in_review")
    r = portal.post(f"/v1/client/requests/{req['id']}", json={"notes": "Peak at 09:00 UTC."}, headers=headers)
    edited = r.json()["request"]
    assert edited["notes"] == "Peak at 09:00 UTC." and edited["status"] == "in_review"
    assert edited["setup"]["gpu"]["model"] == "h100_pcie"  # unsent parts stay
    assert edited["events"][-1]["status"] == "in_review" and edited["events"][-1]["actor_kind"] == "client"
    cleared = portal.post(f"/v1/client/requests/{req['id']}", json={"notes": ""}, headers=headers).json()
    assert cleared["request"]["notes"] is None

    err(portal.post(f"/v1/client/requests/{req['id']}", json={}, headers=headers), 422, "invalid_input")
    move_request(portal_ctx, req["id"], "accepted", "Accepted: we are preparing the profile.")
    r = portal.post(f"/v1/client/requests/{req['id']}", json={"notes": "late"}, headers=headers)
    err(r, 409, "not_editable")
    assert get(portal, headers, req["id"])["can_edit"] is False


@pytest.mark.parametrize("status", ["accepted", "live", "improved", "deployed"])
def test_deployment_steps_once_accepted(portal, portal_ctx, status):
    headers, _ = sign_up(portal)
    req = send(portal, headers)
    move_request(portal_ctx, req["id"], status)
    got = get(portal, headers, req["id"])
    d = got["deploy"]
    assert d["base_image"] == "vllm/vllm-openai:v0.34.0"
    assert d["patch_url"] == f"{portal_ctx.settings.public_origin}/v1/champions/1/artifact"
    assert d["patch_urls"] == [d["patch_url"]]
    assert "--max-model-len 32768" in d["engine_args"] and "--enable-prefix-caching" in d["engine_args"]
    assert "FROM vllm/vllm-openai:v0.34.0@sha256:" in d["dockerfile"]
    assert f"ADD {d['patch_url']} /tmp/ramspan/champion-v1.tar.gz" in d["dockerfile"]
    assert 'patch -d "$site" -p1 --forward --batch < patch.diff' in d["dockerfile"]
    assert d["run_command"].startswith("docker build -t ramspan-engine:champion-v1 .\ndocker run --gpus all")
    assert (
        "--model Qwen/Qwen3.8-27B-FP8" in d["run_command"] and "--gpu-memory-utilization" in d["run_command"]
    )
    assert "OpenAI-compatible" in d["note"]
    assert got["can_edit"] is False and got["can_withdraw"] is (status != "deployed")


def test_a_profile_given_to_a_request_shows_its_results_and_steps(portal, portal_ctx):
    headers, _ = sign_up(portal)
    req = send(portal, headers, OTHER_SETUP)
    move_request(portal_ctx, req["id"], "accepted", profile_id="ramspan-p1-h100pcie-qwen38-27b-fp8")
    got = get(portal, headers, req["id"])
    assert got["matched"] is False and got["profile"]["profile_id"] == "ramspan-p1-h100pcie-qwen38-27b-fp8"
    assert got["deploy"]["base_image"] == "vllm/vllm-openai:v0.34.0"


def test_a_profile_still_in_preparation_shows_no_results_yet(portal, portal_ctx):
    headers, _ = sign_up(portal)
    req = send(portal, headers, OTHER_SETUP)
    move_request(portal_ctx, req["id"], "live", profile_id="ramspan-p9-example")
    got = get(portal, headers, req["id"])
    assert got["profile"] is None and got["deploy"] is None
    assert got["status_label"] == "Miners competing"


def test_messages_and_a_closed_request(portal, portal_ctx):
    headers, _ = sign_up(portal)
    req = send(portal, headers, OTHER_SETUP)
    move_request(portal_ctx, req["id"], "in_review", "Thanks, we are looking at your traffic shape.")
    move_request(portal_ctx, req["id"], "declined", "Thanks for the details; we will follow up by email.")
    got = get(portal, headers, req["id"])
    assert got["status_label"] == "Closed"
    assert got["status_note"] == "Thanks for the details; we will follow up by email."
    assert [(e["status_label"], e["actor_kind"], e["message"]) for e in got["events"][1:]] == [
        ("In review", "team", "Thanks, we are looking at your traffic shape."),
        ("Closed", "team", "Thanks for the details; we will follow up by email."),
    ]
    assert got["deploy"] is None and not got["can_edit"] and not got["can_withdraw"]
    err(portal.post(f"/v1/client/requests/{req['id']}/withdraw", headers=headers), 409, "not_editable")


def test_withdraw(portal, portal_ctx):
    headers, _ = sign_up(portal)
    req = send(portal, headers)
    r = portal.post(
        f"/v1/client/requests/{req['id']}/withdraw", json={"reason": "We moved to H200s."}, headers=headers
    )
    assert r.status_code == 200, r.text
    got = r.json()["request"]
    assert (got["status"], got["status_label"]) == ("withdrawn", "Withdrawn")
    assert got["status_note"] == "You withdrew this request."
    assert got["events"][-1] | {"at": None} == {
        "at": None,
        "status": "withdrawn",
        "status_label": "Withdrawn",
        "actor_kind": "client",
        "actor_name": "Ada Lovelace",
        "message": "We moved to H200s.",
    }
    assert not got["can_edit"] and not got["can_withdraw"]
    err(portal.post(f"/v1/client/requests/{req['id']}/withdraw", headers=headers), 409, "not_editable")
    err(
        portal.post(f"/v1/client/requests/{req['id']}", json={"notes": "x"}, headers=headers),
        409,
        "not_editable",
    )
    # without a reason, from a later state
    other = send(portal, headers)
    move_request(portal_ctx, other["id"], "live")
    got = portal.post(f"/v1/client/requests/{other['id']}/withdraw", headers=headers).json()["request"]
    assert got["status"] == "withdrawn" and got["events"][-1]["message"] is None


def test_every_change_is_one_event(portal, portal_ctx):
    headers, _ = sign_up(portal)
    req = send(portal, headers)
    portal.post(f"/v1/client/requests/{req['id']}", json={"notes": "a"}, headers=headers)
    portal.post(
        f"/v1/client/requests/{req['id']}", json={"setup": OTHER_SETUP, "notes": "b"}, headers=headers
    )
    portal.post(f"/v1/client/requests/{req['id']}/withdraw", headers=headers)
    with tx(portal_ctx.engine) as conn:
        rows = conn.execute(
            select(profile_request_events.c.status, profile_request_events.c.actor_kind).order_by(
                profile_request_events.c.id
            )
        ).all()
        row = conn.execute(select(profile_requests)).one()
    assert [tuple(r) for r in rows] == [("submitted", "client")] * 3 + [("withdrawn", "client")]
    assert row.matched_profile_id is None and row.notes == "b"

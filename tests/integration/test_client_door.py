"""The client door: ramspan.com's servers call the client portal's routes with the proxy key, and the proxy stamps
them x-ramspan-channel: client. That door reaches the portal's routes and nothing else; the public door and the
miner door refuse the portal's routes. Requests on the operator's own machine reach them as before."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from .client_helpers import PASSWORD, err

pytestmark = pytest.mark.db


def through(app, channel: str | None) -> TestClient:
    return TestClient(
        app, base_url="https://testserver", headers={"x-ramspan-channel": channel} if channel else {}
    )


def test_the_client_door_serves_the_portals_routes(portal):
    assert portal.get("/v1/client/options").status_code == 200
    assert portal.get("/v1/client/booking").status_code == 200
    r = portal.post(
        "/v1/client/signup",
        json={"name": "Ada", "email": "door@example.com", "company": "Acme", "password": PASSWORD},
    )
    assert r.status_code == 201, r.text
    # reached the route: refused for the missing session, not by the door
    err(portal.get("/v1/client/me"), 401, "signed_out")


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("get", "/v1/meta"),
        ("get", "/v1/dashboard"),
        ("get", "/v1/profile"),
        ("get", "/v1/champions/1/artifact"),
        ("post", "/v1/auth/demo"),
        ("post", "/v1/auth/challenge"),
        ("get", "/v1/miner/submissions"),
        ("post", "/v1/worker/lease"),
        ("post", "/v1/demo/reset"),
        ("get", "/v1/validator/workspace"),
        ("get", "/openapi.json"),
        ("get", "/docs"),
        ("get", "/v1/client"),
        ("get", "/v1/client/../meta"),
        ("put", "/v1/client/me"),
        ("delete", "/v1/client/requests/req_x"),
    ],
)
def test_the_client_door_refuses_everything_else(portal_app, method, path):
    r = getattr(through(portal_app, "client"), method)(path)
    assert r.status_code == 403, (path, r.status_code, r.text[:200])
    assert r.json()["error"]["code"] in {"not_on_client_door", "local_only"}


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("get", "/v1/client/options"),
        ("get", "/v1/client/booking"),
        ("get", "/v1/client/me"),
        ("get", "/v1/client/invites/abc"),
        ("post", "/v1/client/signup"),
        ("post", "/v1/client/signin"),
    ],
)
def test_the_public_door_refuses_the_portals_routes(portal_app, method, path):
    r = getattr(through(portal_app, "public"), method)(path)
    assert r.status_code == 403 and r.json()["error"]["code"] == "local_only", (path, r.text[:200])


def test_the_miner_door_refuses_the_portals_routes(portal_app):
    r = through(portal_app, "miner").get("/v1/client/options")
    assert r.status_code == 403 and r.json()["error"]["code"] == "not_on_miner_door"


def test_an_unknown_stamp_is_refused_like_the_public_door(portal_app):
    r = through(portal_app, "clients").get("/v1/client/options")
    assert r.status_code == 403 and r.json()["error"]["code"] == "local_only"


def test_local_requests_reach_the_portals_routes(portal_app):
    local = through(portal_app, None)
    assert local.get("/v1/client/options").status_code == 200
    assert local.get("/v1/meta").status_code == 200


def test_the_public_reads_are_unchanged_for_the_public_door(portal_app):
    assert through(portal_app, "public").get("/v1/overview").status_code == 200


def test_a_malformed_request_names_the_fields_to_correct(portal):
    body = err(portal.post("/v1/client/signup", json={"email": "x"}), 422, "invalid_input")
    assert {f["field"] for f in body["fields"]} >= {"name", "company", "password", "email"}
    body = err(portal.post("/v1/client/signup", content=b"not json"), 422, "invalid_input")
    assert body["fields"]


def test_other_routes_keep_their_own_validation_answer(portal_app):
    r = through(portal_app, None).post("/v1/auth/challenge", json={})
    assert r.status_code == 422 and "detail" in r.json()

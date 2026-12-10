"""Client accounts through the client door: sign-up, sign-in, sessions, the account's details and password,
attempt limits, accounts on hold or closed, invitation links, and help with a forgotten password."""

from __future__ import annotations

from datetime import timedelta

import pytest
from ramspan_api.store.db import now, tx
from ramspan_api.store.schema import (
    client_accounts,
    client_auth_attempts,
    client_help_requests,
    client_invites,
    client_sessions,
)
from sqlalchemy import select, update

from .client_helpers import PASSWORD, account_id, err, invitation, link_for, session, set_account, sign_up

pytestmark = pytest.mark.db


def sign_in(portal, email="ada@example.com", password=PASSWORD, ip="203.0.113.7"):
    return portal.post(
        "/v1/client/signin", json={"email": email, "password": password}, headers={"x-ramspan-client-ip": ip}
    )


# --- sign-up -------------------------------------------------------------------------------------------------


def test_sign_up_opens_an_account_and_a_session(portal, portal_ctx):
    headers, body = sign_up(portal, email="  Ada@Example.com ", job_title="CTO")
    account = body["account"]
    assert account["id"].startswith("cli_")
    assert account["email"] == "Ada@Example.com"  # stored as typed, trimmed
    assert account | {"id": None, "created_at": None} == {
        "id": None,
        "email": "Ada@Example.com",
        "name": "Ada Lovelace",
        "company": "Analytical Engines",
        "job_title": "CTO",
        "phone": None,
        "confirmed": False,
        "created_at": None,
    }
    assert body["session"]["token"] and body["session"]["expires_at"].endswith("Z")
    assert portal.get("/v1/client/me", headers=headers).json() == {"account": account}
    with tx(portal_ctx.engine) as conn:
        row = conn.execute(select(client_accounts)).one()
        s = conn.execute(select(client_sessions)).one()
    assert row.password_hash.startswith("scrypt$16384$8$1$") and PASSWORD not in row.password_hash
    assert row.source == "signup" and row.last_signin_at is not None
    assert s.token_hash != body["session"]["token"] and len(s.token_hash) == 64
    assert s.ip == "203.0.113.7" and s.expires_at - s.created_at == timedelta(days=30)


def test_an_email_has_one_account_whatever_its_case(portal):
    sign_up(portal)
    r = portal.post(
        "/v1/client/signup",
        json={"name": "A", "email": "ADA@example.COM", "company": "B", "password": PASSWORD},
    )
    err(r, 409, "email_taken")


@pytest.mark.parametrize(
    ("body", "field"),
    [
        ({"email": "not-an-email"}, "email"),
        ({"email": "a@b"}, "email"),
        ({"name": "   "}, "name"),
        ({"company": ""}, "company"),
        ({"name": "x" * 121}, "name"),
    ],
)
def test_sign_up_checks_each_field(portal, body, field):
    full = {"name": "Ada", "email": "ada@example.com", "company": "Acme", "password": PASSWORD} | body
    fields = err(portal.post("/v1/client/signup", json=full), 422, "invalid_input")["fields"]
    assert [f["field"] for f in fields] == [field]


@pytest.mark.parametrize("password", ["short", "x" * 201, "ada@example.com", " ADA@example.com "])
def test_sign_up_asks_for_a_stronger_password(portal, password):
    r = portal.post(
        "/v1/client/signup",
        json={"name": "Ada", "email": "ada@example.com", "company": "Acme", "password": password},
    )
    err(r, 422, "weak_password")


def test_sign_ups_are_limited_per_network_address(portal, portal_ctx):
    for i in range(5):
        sign_up(portal, email=f"user{i}@example.com", ip="198.51.100.1")
    r = portal.post(
        "/v1/client/signup",
        json={"name": "A", "email": "user9@example.com", "company": "B", "password": PASSWORD},
        headers={"x-ramspan-client-ip": "198.51.100.1"},
    )
    body = err(r, 429, "too_many_attempts")
    assert "minute" in body["message"] and 0 < body["retry_after_s"] <= 3600
    assert int(r.headers["retry-after"]) == body["retry_after_s"]
    sign_up(portal, email="user9@example.com", ip="198.51.100.2")  # another address goes ahead
    with tx(portal_ctx.engine) as conn:  # an hour later the first address goes ahead too
        conn.execute(
            update(client_auth_attempts).values(at=client_auth_attempts.c.at - timedelta(minutes=61))
        )
    sign_up(portal, email="user10@example.com", ip="198.51.100.1")


def test_the_address_is_the_first_one_the_site_passes_on(portal, portal_ctx):
    portal.post(
        "/v1/client/signup",
        json={"name": "A", "email": "list@example.com", "company": "B", "password": PASSWORD},
        headers={"x-ramspan-client-ip": "192.0.2.10, 10.0.0.1"},
    )
    with tx(portal_ctx.engine) as conn:
        assert conn.execute(select(client_sessions.c.ip)).scalar() == "192.0.2.10"


# --- sign-in and sessions ------------------------------------------------------------------------------------


def test_sign_in_with_any_case_of_the_email(portal):
    sign_up(portal)
    r = sign_in(portal, email=" ADA@example.com")
    assert r.status_code == 200, r.text
    assert r.json()["account"]["email"] == "ada@example.com"
    assert portal.get("/v1/client/me", headers=session(r.json()["session"]["token"])).status_code == 200


def test_a_wrong_password_and_an_unknown_email_get_the_same_answer(portal):
    sign_up(portal)
    a = err(sign_in(portal, password="wrong password!"), 401, "bad_credentials")
    b = err(sign_in(portal, email="nobody@example.com"), 401, "bad_credentials")
    assert a == b


def test_sign_out_ends_the_session(portal):
    headers, _ = sign_up(portal)
    assert portal.post("/v1/client/signout", headers=headers).json() == {"ok": True}
    err(portal.get("/v1/client/me", headers=headers), 401, "signed_out")
    assert portal.post("/v1/client/signout", headers=headers).json() == {"ok": True}
    assert portal.post("/v1/client/signout").json() == {"ok": True}


@pytest.mark.parametrize("token", [None, "", "x" * 43, "y" * 500])
def test_a_missing_or_unknown_session_is_signed_out(portal, token):
    headers = {} if token is None else session(token)
    err(portal.get("/v1/client/me", headers=headers), 401, "signed_out")


def test_an_expired_session_is_signed_out(portal, portal_ctx):
    headers, _ = sign_up(portal)
    with tx(portal_ctx.engine) as conn:
        conn.execute(update(client_sessions).values(expires_at=now() - timedelta(seconds=1)))
    err(portal.get("/v1/client/me", headers=headers), 401, "signed_out")


def test_last_use_is_noted_at_most_once_a_minute(portal, portal_ctx):
    headers, _ = sign_up(portal)
    earlier = now() - timedelta(minutes=5)
    with tx(portal_ctx.engine) as conn:
        conn.execute(update(client_sessions).values(last_seen_at=earlier))
    portal.get("/v1/client/me", headers=headers)
    with tx(portal_ctx.engine) as conn:
        first = conn.execute(select(client_sessions.c.last_seen_at)).scalar()
    portal.get("/v1/client/me", headers=headers)
    with tx(portal_ctx.engine) as conn:
        second = conn.execute(select(client_sessions.c.last_seen_at)).scalar()
    assert first > earlier and second == first


# --- attempt limits ------------------------------------------------------------------------------------------


def test_five_failed_sign_ins_for_an_email_wait_fifteen_minutes(portal, portal_ctx):
    sign_up(portal)
    for _ in range(5):
        err(sign_in(portal, password="wrong password!"), 401, "bad_credentials")
    body = err(sign_in(portal), 429, "too_many_attempts")  # even the right password waits
    assert 840 < body["retry_after_s"] <= 900 and "15 minutes" in body["message"]
    assert sign_in(portal, email="other@example.com").status_code == 401  # other emails go on
    with tx(portal_ctx.engine) as conn:
        conn.execute(
            update(client_auth_attempts).values(at=client_auth_attempts.c.at - timedelta(minutes=16))
        )
    assert sign_in(portal).status_code == 200


def test_thirty_failed_sign_ins_from_one_address_wait(portal):
    for i in range(30):
        err(sign_in(portal, email=f"guess{i}@example.com", ip="198.51.100.9"), 401, "bad_credentials")
    err(sign_in(portal, email="guess99@example.com", ip="198.51.100.9"), 429, "too_many_attempts")
    err(sign_in(portal, email="guess99@example.com", ip="198.51.100.10"), 401, "bad_credentials")


def test_successful_sign_ins_do_not_count(portal):
    sign_up(portal)
    for _ in range(8):
        assert sign_in(portal).status_code == 200


# --- the account ---------------------------------------------------------------------------------------------


def test_update_the_accounts_details(portal):
    headers, _ = sign_up(portal)
    r = portal.post(
        "/v1/client/me",
        json={
            "name": " Ada King ",
            "company": "Engines Ltd",
            "job_title": "Head of AI",
            "phone": "+44 20 1234",
        },
        headers=headers,
    )
    assert r.status_code == 200, r.text
    a = r.json()["account"]
    assert (a["name"], a["company"], a["job_title"], a["phone"]) == (
        "Ada King",
        "Engines Ltd",
        "Head of AI",
        "+44 20 1234",
    )
    a = portal.post("/v1/client/me", json={"phone": ""}, headers=headers).json()["account"]
    assert a["phone"] is None and a["job_title"] == "Head of AI"  # unsent fields stay
    err(portal.post("/v1/client/me", json={"name": " "}, headers=headers), 422, "invalid_input")
    err(portal.post("/v1/client/me", json={"name": "x"}), 401, "signed_out")


def test_a_new_password_signs_out_the_other_sessions(portal):
    here, _ = sign_up(portal)
    elsewhere = session(sign_in(portal).json()["session"]["token"])
    change = {"current_password": PASSWORD, "new_password": "a brand new passphrase"}
    err(
        portal.post("/v1/client/me/password", json=change | {"current_password": "wrong one!"}, headers=here),
        401,
        "bad_credentials",
    )
    err(
        portal.post("/v1/client/me/password", json=change | {"new_password": "short"}, headers=here),
        422,
        "weak_password",
    )
    assert portal.post("/v1/client/me/password", json=change, headers=here).json() == {"ok": True}
    assert portal.get("/v1/client/me", headers=here).status_code == 200
    err(portal.get("/v1/client/me", headers=elsewhere), 401, "signed_out")
    err(sign_in(portal), 401, "bad_credentials")
    assert sign_in(portal, password="a brand new passphrase").status_code == 200


def test_wrong_current_passwords_count_as_failed_sign_ins(portal):
    headers, _ = sign_up(portal)
    for _ in range(5):
        r = portal.post(
            "/v1/client/me/password",
            json={"current_password": "wrong one!", "new_password": "a brand new passphrase"},
            headers=headers,
        )
        err(r, 401, "bad_credentials")
    r = portal.post(
        "/v1/client/me/password",
        json={"current_password": PASSWORD, "new_password": "a brand new passphrase"},
        headers=headers,
    )
    err(r, 429, "too_many_attempts")


# --- accounts on hold or closed ------------------------------------------------------------------------------


def test_an_account_on_hold_is_refused(portal, portal_ctx):
    headers, _ = sign_up(portal)
    set_account(portal_ctx, "ada@example.com", disabled_at=now())
    err(portal.get("/v1/client/me", headers=headers), 403, "account_disabled")
    err(portal.get("/v1/client/requests", headers=headers), 403, "account_disabled")
    err(sign_in(portal), 403, "account_disabled")
    err(sign_in(portal, password="wrong password!"), 401, "bad_credentials")
    set_account(portal_ctx, "ada@example.com", disabled_at=None)
    assert portal.get("/v1/client/me", headers=headers).status_code == 200


def test_a_closed_account_is_signed_out_and_its_email_is_free_again(portal, portal_ctx):
    headers, _ = sign_up(portal)
    set_account(portal_ctx, "ada@example.com", deleted_at=now())
    err(portal.get("/v1/client/me", headers=headers), 401, "signed_out")
    err(sign_in(portal), 401, "bad_credentials")
    again, body = sign_up(portal)
    assert portal.get("/v1/client/me", headers=again).json()["account"]["id"] == body["account"]["id"]
    assert body["account"]["id"] == account_id(portal_ctx, "ada@example.com")


# --- invitation links ----------------------------------------------------------------------------------------


def test_an_invitation_link_shows_who_it_is_for_and_sets_the_password(portal, portal_ctx):
    token = invitation(portal_ctx)
    assert portal.get(f"/v1/client/invites/{token}").json() == {
        "email": "grace@example.com",
        "name": "Grace Hopper",
        "company": "Compilers Inc",
        "has_password": False,
    }
    err(sign_in(portal, email="grace@example.com"), 401, "bad_credentials")  # no password yet
    err(portal.post(f"/v1/client/invites/{token}/accept", json={"password": "short"}), 422, "weak_password")
    r = portal.post(f"/v1/client/invites/{token}/accept", json={"password": PASSWORD})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["account"]["email"] == "grace@example.com" and body["session"]["token"]
    assert portal.get("/v1/client/me", headers=session(body["session"]["token"])).status_code == 200
    assert sign_in(portal, email="grace@example.com").status_code == 200
    # a link works once
    err(portal.get(f"/v1/client/invites/{token}"), 410, "invite_invalid")
    err(portal.post(f"/v1/client/invites/{token}/accept", json={"password": PASSWORD}), 410, "invite_invalid")


def test_an_expired_or_unknown_link_is_invalid(portal, portal_ctx):
    expired = invitation(portal_ctx, days=-1)
    err(portal.get(f"/v1/client/invites/{expired}"), 410, "invite_invalid")
    err(
        portal.post(f"/v1/client/invites/{expired}/accept", json={"password": PASSWORD}),
        410,
        "invite_invalid",
    )
    err(portal.get("/v1/client/invites/unknown-token"), 410, "invite_invalid")


def test_a_link_for_an_account_on_hold_or_closed_is_invalid(portal, portal_ctx):
    token = invitation(portal_ctx)
    set_account(portal_ctx, "grace@example.com", disabled_at=now())
    err(portal.get(f"/v1/client/invites/{token}"), 410, "invite_invalid")
    err(portal.post(f"/v1/client/invites/{token}/accept", json={"password": PASSWORD}), 410, "invite_invalid")
    set_account(portal_ctx, "grace@example.com", disabled_at=None, deleted_at=now())
    err(portal.get(f"/v1/client/invites/{token}"), 410, "invite_invalid")
    err(portal.post(f"/v1/client/invites/{token}/accept", json={"password": PASSWORD}), 410, "invite_invalid")


def test_an_expired_earlier_link_stays_closed_after_a_newer_one(portal, portal_ctx):
    """A newer link ends the earlier ones by expiring them; the earlier link is then invalid."""
    first = invitation(portal_ctx)
    with tx(portal_ctx.engine) as conn:
        conn.execute(update(client_invites).values(expires_at=now() - timedelta(seconds=1)))
    second = link_for(portal_ctx, account_id(portal_ctx, "grace@example.com"))
    err(portal.post(f"/v1/client/invites/{first}/accept", json={"password": PASSWORD}), 410, "invite_invalid")
    assert portal.post(f"/v1/client/invites/{second}/accept", json={"password": PASSWORD}).status_code == 200
    with tx(portal_ctx.engine) as conn:
        used = (
            conn.execute(select(client_invites.c.used_at).order_by(client_invites.c.created_at))
            .scalars()
            .all()
        )
    assert len(used) == 2 and all(used)  # accepting marks every link of the account used, in its transaction


def test_one_link_spends_the_accounts_other_links(portal, portal_ctx):
    first = invitation(portal_ctx)
    second = link_for(portal_ctx, account_id(portal_ctx, "grace@example.com"))
    assert portal.post(f"/v1/client/invites/{second}/accept", json={"password": PASSWORD}).status_code == 200
    err(portal.get(f"/v1/client/invites/{first}"), 410, "invite_invalid")


def test_unknown_links_count_towards_the_address_limit(portal):
    for i in range(30):
        err(
            portal.get(f"/v1/client/invites/guess-{i}", headers={"x-ramspan-client-ip": "198.51.100.20"}),
            410,
            "invite_invalid",
        )
    r = portal.get("/v1/client/invites/guess-x", headers={"x-ramspan-client-ip": "198.51.100.20"})
    err(r, 429, "too_many_attempts")


# --- a forgotten password ------------------------------------------------------------------------------------


def help_for(portal, email, ip="203.0.113.40"):
    return portal.post("/v1/client/password-help", json={"email": email}, headers={"x-ramspan-client-ip": ip})


def help_rows(ctx):
    with tx(ctx.engine) as conn:
        return conn.execute(select(client_help_requests).order_by(client_help_requests.c.created_at)).all()


def test_password_help_answers_alike_for_every_address(portal, portal_ctx):
    sign_up(portal)
    known = help_for(portal, " ADA@example.com ")
    unknown = help_for(portal, "nobody@example.com")
    assert known.status_code == unknown.status_code == 200
    assert known.json() == unknown.json() == {"ok": True, "delivery": "team"}
    rows = help_rows(portal_ctx)
    assert [(r.email, r.kind, r.handled_at) for r in rows] == [
        ("ADA@example.com", "password", None),
        ("nobody@example.com", "password", None),
    ]
    assert rows[0].account_id == account_id(portal_ctx, "ada@example.com") and rows[1].account_id is None


def test_one_open_password_request_per_address(portal, portal_ctx):
    sign_up(portal)
    assert help_for(portal, "ada@example.com").status_code == 200
    assert help_for(portal, "Ada@Example.com").status_code == 200
    assert len(help_rows(portal_ctx)) == 1
    with tx(portal_ctx.engine) as conn:
        conn.execute(update(client_help_requests).values(handled_at=now(), handled_by="RamSpan"))
    assert help_for(portal, "ada@example.com").status_code == 200
    assert [r.handled_at is None for r in help_rows(portal_ctx)] == [False, True]


def test_password_help_checks_the_address(portal):
    err(help_for(portal, "not-an-email"), 422, "invalid_input")


def test_password_requests_are_limited_per_email_and_per_address(portal):
    for i in range(3):
        assert help_for(portal, "ada@example.com", ip=f"203.0.113.{50 + i}").status_code == 200
    body = err(help_for(portal, "ada@example.com", ip="203.0.113.60"), 429, "too_many_attempts")
    assert body["retry_after_s"] > 0
    for i in range(10):
        assert help_for(portal, f"someone{i}@example.com", ip="198.51.100.30").status_code == 200
    err(help_for(portal, "someone-else@example.com", ip="198.51.100.30"), 429, "too_many_attempts")


def test_a_sign_in_link_sets_a_new_password_and_signs_out_everywhere(portal, portal_ctx):
    first, body = sign_up(portal)
    second = session(sign_in(portal).json()["session"]["token"])
    token = link_for(portal_ctx, body["account"]["id"])
    assert portal.get(f"/v1/client/invites/{token}").json()["has_password"] is True
    new_password = "a fresh and longer phrase"
    r = portal.post(f"/v1/client/invites/{token}/accept", json={"password": new_password})
    assert r.status_code == 200, r.text
    for old in (first, second):
        err(portal.get("/v1/client/me", headers=old), 401, "signed_out")
    assert portal.get("/v1/client/me", headers=session(r.json()["session"]["token"])).status_code == 200
    err(sign_in(portal), 401, "bad_credentials")
    assert sign_in(portal, password=new_password).status_code == 200

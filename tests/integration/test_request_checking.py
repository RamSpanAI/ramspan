"""Migration 0012: stored client requests and every step of their history move to the "checking" status, the
request table's check constraint names it, and the downgrade moves them back."""

from __future__ import annotations

import importlib.util
import os

import pytest
from alembic import command
from alembic.config import Config
from ramspan_api.config import ROOT
from ramspan_api.store.db import make_engine, tx
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from .helpers import TEST_URL

pytestmark = pytest.mark.db

VERSIONS = ROOT / "services/api/migrations/versions"


def revision_0012():
    spec = importlib.util.spec_from_file_location("migration_0012", VERSIONS / "0012_request_checking.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def statuses(engine) -> tuple[dict, list]:
    with tx(engine) as conn:
        requests = dict(conn.execute(text("select id, status from profile_requests")).all())
        events = [
            tuple(r)
            for r in conn.execute(text("select request_id, status from profile_request_events order by id"))
        ]
    return requests, events


def test_stored_requests_and_their_history_move_to_checking_and_back():
    os.environ["RAMSPAN_MIGRATE_URL"] = TEST_URL
    cfg = Config(str(ROOT / "alembic.ini"))
    earlier = revision_0012().EARLIER
    assert earlier != "checking"
    command.downgrade(cfg, "base")
    command.upgrade(cfg, "0011")
    engine = make_engine(TEST_URL)
    with tx(engine) as conn:
        conn.execute(
            text("insert into client_accounts (id, email, name, company) values ('acc', 'a@b.co', 'A', 'B')")
        )
        for rid, status in (("r1", earlier), ("r2", "submitted"), ("r3", "accepted")):
            conn.execute(
                text(
                    "insert into profile_requests (id, account_id, status, setup) values (:i, 'acc', :s, '{}')"
                ),
                {"i": rid, "s": status},
            )
        for rid, status in (("r1", "submitted"), ("r1", earlier), ("r3", earlier), ("r3", "accepted")):
            conn.execute(
                text(
                    "insert into profile_request_events (request_id, status, actor_kind) values (:i, :s, 'team')"
                ),
                {"i": rid, "s": status},
            )
    before = statuses(engine)

    command.upgrade(cfg, "head")
    assert statuses(engine) == (
        {"r1": "checking", "r2": "submitted", "r3": "accepted"},
        [("r1", "submitted"), ("r1", "checking"), ("r3", "checking"), ("r3", "accepted")],
    )
    with pytest.raises(IntegrityError), tx(engine) as conn:
        conn.execute(text("update profile_requests set status = :s where id = 'r2'"), {"s": earlier})

    command.downgrade(cfg, "0011")
    assert statuses(engine) == before
    with pytest.raises(IntegrityError), tx(engine) as conn:
        conn.execute(text("update profile_requests set status = 'checking' where id = 'r2'"))

    command.upgrade(cfg, "head")
    assert statuses(engine)[0]["r1"] == "checking"
    engine.dispose()

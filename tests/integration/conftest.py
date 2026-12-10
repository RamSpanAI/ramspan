"""Fixtures for the client portal's tests: one database per test module, cleared before each test."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from ramspan_api.main import create_app

from .client_helpers import CLIENT, fresh, give_results
from .helpers import make_ctx


@pytest.fixture(scope="module")
def portal_ctx(tmp_path_factory):
    ctx = make_ctx(tmp_path_factory.mktemp("clients"))
    give_results(ctx)
    return ctx


@pytest.fixture
def portal_app(portal_ctx):
    fresh(portal_ctx)
    return create_app(portal_ctx)


@pytest.fixture
def portal(portal_app):
    """ramspan.com's server, calling through the client door."""
    return TestClient(portal_app, base_url="https://testserver", headers=CLIENT)

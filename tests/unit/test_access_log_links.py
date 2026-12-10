"""The API's access log shows a client's invitation or sign-in link with its token masked."""

from __future__ import annotations

import logging

from ramspan_api.main import MaskLinkTokens


def record(*args) -> logging.LogRecord:
    return logging.LogRecord(
        "uvicorn.access", logging.INFO, __file__, 1, '%s - "%s %s HTTP/%s" %d', args, None
    )


def test_link_tokens_are_masked():
    r = record("127.0.0.1:5000", "GET", "/v1/client/invites/TXE2tk4uIMQj3kVFNa5No7U", "1.1", 200)
    assert MaskLinkTokens().filter(r) is True
    assert r.getMessage() == '127.0.0.1:5000 - "GET /v1/client/invites/… HTTP/1.1" 200'


def test_accepting_a_link_is_masked_too():
    r = record("127.0.0.1:5000", "POST", "/v1/client/invites/abc-DEF_123/accept", "1.1", 200)
    MaskLinkTokens().filter(r)
    assert "/v1/client/invites/…/accept" in r.getMessage() and "abc-DEF_123" not in r.getMessage()


def test_other_paths_stay_as_they_are():
    r = record("127.0.0.1:5000", "GET", "/v1/client/requests/req_123", "1.1", 200)
    MaskLinkTokens().filter(r)
    assert "/v1/client/requests/req_123" in r.getMessage()

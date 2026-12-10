"""Client passwords: scrypt hashes in a fixed format, the password rules, and the wait after many attempts."""

from __future__ import annotations

import base64
from datetime import UTC, datetime, timedelta

from ramspan_api.services import clients
from ramspan_api.services.clients import Limit, hash_password, password_problem, retry_after, verify_password

AT = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)


def test_a_hash_names_its_parameters_salt_and_key():
    stored = hash_password("a long enough password")
    scheme, n, r, p, salt, key = stored.split("$")
    assert (scheme, n, r, p) == ("scrypt", "16384", "8", "1")
    assert len(base64.b64decode(salt)) == 16 and len(base64.b64decode(key)) == 32


def test_the_same_password_hashes_differently_each_time():
    assert hash_password("a long enough password") != hash_password("a long enough password")


def test_verify_accepts_the_password_and_refuses_others():
    stored = hash_password("a long enough password")
    assert verify_password("a long enough password", stored)
    assert not verify_password("a long enough passworD", stored)
    assert not verify_password("", stored)


def test_an_account_without_a_password_or_with_a_malformed_hash_refuses_every_password():
    for stored in (None, "", "scrypt$1$2$3", "bcrypt$16384$8$1$AAAA$AAAA", "scrypt$16384$8$1$!!$!!"):
        assert not verify_password("a long enough password", stored)


def test_any_json_string_can_be_a_password():
    odd = "\ud800 lone surrogate \x00 and more"
    assert verify_password(odd, hash_password(odd))
    assert not verify_password("\ud801 lone surrogate \x00 and more", hash_password(odd))


def test_verify_reads_the_parameters_from_the_hash(monkeypatch):
    monkeypatch.setattr(clients, "SCRYPT_N", 2**10)
    stored = hash_password("a long enough password")
    monkeypatch.undo()
    assert stored.split("$")[1] == "1024"
    assert verify_password("a long enough password", stored)


def test_password_rules():
    assert password_problem("x" * 9, "ada@example.com") == "Use 10 to 200 characters."
    assert password_problem("x" * 10, "ada@example.com") is None
    assert password_problem("x" * 200, "ada@example.com") is None
    assert password_problem("x" * 201, "ada@example.com") == "Use 10 to 200 characters."
    assert "email" in password_problem("Ada@Example.com", " ada@example.com ")


def test_the_wait_starts_at_the_limit_and_ends_when_the_oldest_counted_attempt_leaves_the_window():
    limit = Limit("email", 5, timedelta(minutes=15))
    times = [AT - timedelta(minutes=m) for m in (14, 10, 6, 3)]
    assert retry_after(times, limit, AT) is None
    times.append(AT - timedelta(minutes=1))
    assert retry_after(times, limit, AT) == timedelta(minutes=1)  # the one 14 minutes ago leaves in a minute
    times.append(AT - timedelta(seconds=30))
    assert retry_after(times, limit, AT) == timedelta(minutes=5)  # now the one 10 minutes ago must leave too


def test_attempts_outside_the_window_do_not_count():
    limit = Limit("ip", 5, timedelta(minutes=15))
    old = [AT - timedelta(minutes=16 + m) for m in range(10)]
    assert retry_after(old, limit, AT) is None


def test_times_are_utc_with_a_z():
    assert clients.iso(datetime(2026, 12, 14, 15, 0, tzinfo=UTC)) == "2026-12-14T15:00:00Z"
    assert clients.iso(datetime(2026, 12, 14, 15, 0, 1, 123456, tzinfo=UTC)) == "2026-12-14T15:00:01.123Z"
    assert clients.iso(None) is None

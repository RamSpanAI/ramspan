"""A profile version keeps the exact body and rule hash it was published with. Versions 1.0.0 to 1.4.1 carry two
deadline entries the code no longer defines (``OLDER_DEADLINES``): a stored body keeps them, so each of those
versions loads from the database with the hash it has always had. Profile 1.4.2 is 1.4.1 without them."""

from __future__ import annotations

import json

import pytest
from pydantic import ValidationError
from ramspan_protocol.canonical import record_hash
from ramspan_protocol.rules import ProfileVersion

from tests.conftest import OLDER_DEADLINES, WITH_OLDER_DEADLINES, profile_file, published_body

# the rule hash each version was published with
PUBLISHED = {
    "1.0.0": "6c2dc19bff67d2114819b8e5a15b59db76172f2fcdaf5881124ac8fb1ffb7519",
    "1.1.0": "418e54c0f4459ccbf0ea0c6cf1e65bf282e138bdbd079cb2c2d0008574d128c4",
    "1.2.0": "6b4e6b4838b7c395ba496d348da0dd30d86afd2be6a7d8ad7cbba95c01994686",
    "1.3.0": "4e3484bb77dfa3b9f031248737cbe78bc65b5c04f4e34bb2efaaef2071013b7b",
    "1.4.0": "79635960b45d9f05e69c3afd4ff8f13d7a16f63a540b3f80a00bfd41911ef77c",
    "1.4.1": "ef41141efd1f87c3d02e5c01feb38aeacf36bc50f2d8b7beba28215b6de930c1",
    "1.4.2": "74e1ea93622b0e074746f16cde166bfc2a7bbd5eec938a0b2b409a0cb6775c46",
}


@pytest.mark.parametrize("version", sorted(PUBLISHED))
def test_a_stored_version_loads_with_its_exact_body_and_hash(version):
    stored = json.loads(json.dumps(published_body(version)))  # as read back from the database
    p = ProfileVersion.model_validate(stored)
    assert p.body() == stored
    assert p.rule_hash() == record_hash(stored) == PUBLISHED[version]
    assert ProfileVersion.model_validate(p.body()) == p


@pytest.mark.parametrize("version", WITH_OLDER_DEADLINES)
def test_the_older_deadline_entries_stay_in_the_body_and_its_hash(version):
    stored = published_body(version)
    p = ProfileVersion.model_validate(stored)
    assert {k: p.body()["deadlines"][k] for k in OLDER_DEADLINES} == OLDER_DEADLINES
    assert p.deadlines.model_extra == OLDER_DEADLINES
    # without them it is a different body, with a different hash
    trimmed = {
        **stored,
        "deadlines": {k: v for k, v in stored["deadlines"].items() if k not in OLDER_DEADLINES},
    }
    assert ProfileVersion.model_validate(trimmed).rule_hash() != PUBLISHED[version]


def test_profile_1_4_2_is_1_4_1_without_the_older_deadline_entries():
    old, new = published_body("1.4.1"), published_body("1.4.2")
    assert {k for k in old if old[k] != new[k]} == {"version", "deadlines"}
    assert set(old["deadlines"]) - set(new["deadlines"]) == set(OLDER_DEADLINES)
    assert {k: v for k, v in old["deadlines"].items() if k not in OLDER_DEADLINES} == new["deadlines"]
    a, b = profile_file("1.4.1"), profile_file("1.4.2")
    assert {k for k in a if a[k] != b[k]} == {"version"} and b["version"] == "1.4.2"
    assert ProfileVersion.model_validate(new).deadlines.model_extra == {}


@pytest.mark.parametrize("value", ["14 days", 1.5, True, None])
def test_a_deadline_entry_is_a_whole_number_of_seconds(value):
    raw = profile_file("1.4.2")
    with pytest.raises(ValidationError):
        ProfileVersion.model_validate({**raw, "deadlines": {"older_window_s": value}})

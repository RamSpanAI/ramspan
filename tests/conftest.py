import json
import pathlib

import pytest
from ramspan_protocol.rules import ProfileVersion

ROOT = pathlib.Path(__file__).resolve().parents[1]

# Profile versions 1.0.0 to 1.4.1 were published, and are stored, with two more deadline entries of 14 days each.
# Nothing reads them and the code no longer defines them; a stored body keeps them, and so the rule hash it was
# published with. Their names as stored, in UTF-8 hex:
OLDER_DEADLINES = {
    bytes.fromhex(name).decode(): 14 * 24 * 3600
    for name in ("7265766965775f73", "7265766965775f657874656e73696f6e5f73")
}
WITH_OLDER_DEADLINES = ("1.0.0", "1.1.0", "1.2.0", "1.3.0", "1.4.0", "1.4.1")


def profile_file(version: str) -> dict:
    return json.loads((ROOT / f"config/profiles/ramspan-p1@{version}.json").read_text())


def published_body(version: str) -> dict:
    """Profile ``version`` exactly as it was published and is stored."""
    raw = profile_file(version)
    if version in WITH_OLDER_DEADLINES:
        raw["deadlines"] = {**raw["deadlines"], **OLDER_DEADLINES}
    return ProfileVersion.model_validate(raw).body()


@pytest.fixture(scope="session")
def profile() -> ProfileVersion:
    return ProfileVersion.model_validate(
        json.loads((ROOT / "config/profiles/ramspan-p1@1.2.0.json").read_text())
    )

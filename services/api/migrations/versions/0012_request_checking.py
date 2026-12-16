"""client requests: the step between Received and Accepted is "checking"

A request the team has started to look at is now stored as "checking" (shown to the client as Checking). Every
stored request and every step in a request's history moves to the new value, and the request table's check
constraint names it. The downgrade moves them back.

Revision ID: 0012
Revises: 0011
"""

import importlib.util
from pathlib import Path

import sqlalchemy as sa
from alembic import op

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None

REQUEST_STATES = (
    "submitted",
    "checking",
    "accepted",
    "live",
    "improved",
    "deployed",
    "declined",
    "withdrawn",
)
# the request states as revision 0011 created them; the one this revision renames is the one missing above
_spec = importlib.util.spec_from_file_location(
    "ramspan_migration_0011", Path(__file__).with_name("0011_clients.py")
)
_0011 = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_0011)
REQUEST_STATES_BEFORE: tuple[str, ...] = _0011.REQUEST_STATES
(EARLIER,) = set(REQUEST_STATES_BEFORE) - set(REQUEST_STATES)
CHECKING = "checking"

# the name revision 0011 gave the constraint, kept as it is
STATUS_CHECK = "ck_profile_requests_ck_profile_requests_status"
# every table that stores a request's status: the request itself and each step of its history
STATUS_TABLES = ("profile_requests", "profile_request_events")


def _move(old: str, new: str, states: tuple[str, ...]) -> None:
    op.drop_constraint(op.f(STATUS_CHECK), "profile_requests", type_="check")
    for name in STATUS_TABLES:
        table = sa.table(name, sa.column("status", sa.String))
        op.execute(table.update().where(table.c.status == old).values(status=new))
    op.create_check_constraint(op.f(STATUS_CHECK), "profile_requests", f"status in {states}")


def upgrade() -> None:
    _move(EARLIER, CHECKING, REQUEST_STATES)


def downgrade() -> None:
    _move(CHECKING, EARLIER, REQUEST_STATES_BEFORE)

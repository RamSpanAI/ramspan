"""clients: accounts, profile requests and calls

Companies that serve models on their own GPUs sign in on the site with an email address and a password, describe
their setup, ask for a profile of it, follow the request and book calls with the team. A client who forgot their
password asks for a new sign-in link. Passwords and session tokens
are stored only as hashes. One team calendar: one call per slot, open in weekly windows of the team's time zone.

Revision ID: 0011
Revises: 0010
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None

REQUEST_STATES = (
    "submitted",
    "in_review",
    "accepted",
    "live",
    "improved",
    "deployed",
    "declined",
    "withdrawn",
)
BOOKING_STATES = ("booked", "cancelled", "done", "no_show")
NOW = sa.text("now()")


def _ts(name: str, nullable: bool = True, default: bool = False) -> sa.Column:
    return sa.Column(
        name, sa.DateTime(timezone=True), nullable=nullable, server_default=NOW if default else None
    )


def upgrade() -> None:
    op.create_table(
        "client_accounts",
        sa.Column("id", sa.String(40), primary_key=True),
        sa.Column("email", sa.String(254), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("company", sa.String(160), nullable=False),
        sa.Column("job_title", sa.String(120)),
        sa.Column("phone", sa.String(40)),
        sa.Column("password_hash", sa.Text()),
        sa.Column("source", sa.String(10), nullable=False, server_default=sa.text("'signup'")),
        _ts("confirmed_at"),
        _ts("disabled_at"),
        _ts("deleted_at"),
        _ts("created_at", False, True),
        _ts("updated_at", False, True),
        _ts("last_signin_at"),
        sa.CheckConstraint("source in ('signup','team')", name="ck_client_accounts_source"),
    )
    op.create_index(
        "uq_client_accounts_email_live",
        "client_accounts",
        [sa.text("lower(email)")],
        unique=True,
        postgresql_where=sa.text("deleted_at is null"),
    )

    op.create_table(
        "client_sessions",
        sa.Column("token_hash", sa.String(64), primary_key=True),
        sa.Column(
            "account_id",
            sa.String(40),
            sa.ForeignKey("client_accounts.id", ondelete="CASCADE"),
            nullable=False,
        ),
        _ts("created_at", False, True),
        _ts("expires_at", False),
        _ts("last_seen_at"),
        _ts("revoked_at"),
        sa.Column("ip", sa.String(64)),
        sa.Column("user_agent", sa.String(300)),
    )
    op.create_index("ix_client_sessions_account", "client_sessions", ["account_id"])

    op.create_table(
        "client_invites",
        sa.Column("token_hash", sa.String(64), primary_key=True),
        sa.Column(
            "account_id",
            sa.String(40),
            sa.ForeignKey("client_accounts.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("created_by", sa.String(120), nullable=False),
        _ts("created_at", False, True),
        _ts("expires_at", False),
        _ts("used_at"),
    )

    op.create_table(
        "client_auth_attempts",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("key", sa.String(300), nullable=False),
        sa.Column("ok", sa.Boolean(), nullable=False),
        _ts("at", False, True),
    )
    op.create_index("ix_client_auth_attempts_key", "client_auth_attempts", ["kind", "key", "at"])

    op.create_table(
        "client_help_requests",
        sa.Column("id", sa.String(40), primary_key=True),
        sa.Column("email", sa.String(254), nullable=False),
        sa.Column("account_id", sa.String(40), sa.ForeignKey("client_accounts.id", ondelete="CASCADE")),
        sa.Column("kind", sa.String(20), nullable=False, server_default=sa.text("'password'")),
        _ts("created_at", False, True),
        _ts("handled_at"),
        sa.Column("handled_by", sa.String(120)),
        sa.CheckConstraint("kind in ('password')", name="ck_client_help_requests_kind"),
    )
    op.create_index(
        "ix_client_help_requests_open",
        "client_help_requests",
        ["created_at"],
        postgresql_where=sa.text("handled_at is null"),
    )
    op.create_index("ix_client_help_requests_account", "client_help_requests", ["account_id"])

    op.create_table(
        "profile_requests",
        sa.Column("id", sa.String(40), primary_key=True),
        sa.Column(
            "account_id",
            sa.String(40),
            sa.ForeignKey("client_accounts.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("status", sa.String(20), nullable=False, server_default=sa.text("'submitted'")),
        sa.Column("setup", JSONB(), nullable=False),
        sa.Column("notes", sa.Text()),
        sa.Column("matched_profile_id", sa.String(120)),
        sa.Column("profile_id", sa.String(120)),
        _ts("created_at", False, True),
        _ts("updated_at", False, True),
        _ts("decided_at"),
        sa.CheckConstraint(f"status in {REQUEST_STATES}", name="ck_profile_requests_status"),
    )
    op.create_index("ix_profile_requests_account", "profile_requests", ["account_id", "created_at"])
    op.create_index("ix_profile_requests_status", "profile_requests", ["status", "created_at"])

    op.create_table(
        "profile_request_events",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column(
            "request_id",
            sa.String(40),
            sa.ForeignKey("profile_requests.id", ondelete="CASCADE"),
            nullable=False,
        ),
        _ts("at", False, True),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("actor_kind", sa.String(10), nullable=False),
        sa.Column("actor_name", sa.String(120)),
        sa.Column("message", sa.Text()),
        sa.CheckConstraint(
            "actor_kind in ('client','team','system')", name="ck_profile_request_events_actor_kind"
        ),
    )
    op.create_index("ix_profile_request_events_request", "profile_request_events", ["request_id", "id"])

    op.create_table(
        "booking_settings",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("timezone", sa.String(64), nullable=False, server_default=sa.text("'UTC'")),
        sa.Column("slot_minutes", sa.Integer(), nullable=False, server_default=sa.text("30")),
        sa.Column("min_notice_hours", sa.Integer(), nullable=False, server_default=sa.text("12")),
        sa.Column("horizon_days", sa.Integer(), nullable=False, server_default=sa.text("21")),
        sa.Column("meeting_link", sa.Text()),
        sa.Column("windows", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        _ts("updated_at", False, True),
        sa.Column("updated_by", sa.String(120)),
        sa.CheckConstraint("id = 1", name="ck_booking_settings_single_row"),
    )
    # open for calls Monday to Friday, 13:00-21:00 UTC (9:00-17:00 US Eastern); the team changes this on its site
    windows = [{"weekday": d, "start": "13:00", "end": "21:00"} for d in range(5)]
    op.execute(
        sa.text("insert into booking_settings (id, windows) values (1, cast(:w as jsonb))").bindparams(
            w=__import__("json").dumps(windows)
        )
    )

    op.create_table(
        "booking_blocks",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        _ts("starts_at", False),
        _ts("ends_at", False),
        sa.Column("reason", sa.String(200)),
        sa.Column("created_by", sa.String(120)),
        _ts("created_at", False, True),
    )

    op.create_table(
        "bookings",
        sa.Column("id", sa.String(40), primary_key=True),
        sa.Column(
            "account_id",
            sa.String(40),
            sa.ForeignKey("client_accounts.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("request_id", sa.String(40), sa.ForeignKey("profile_requests.id", ondelete="SET NULL")),
        _ts("starts_at", False),
        _ts("ends_at", False),
        sa.Column("status", sa.String(12), nullable=False, server_default=sa.text("'booked'")),
        sa.Column("topic", sa.String(300)),
        sa.Column("client_timezone", sa.String(64)),
        sa.Column("meeting_link", sa.Text()),
        sa.Column("host_name", sa.String(120)),
        sa.Column("cancelled_by", sa.String(10)),
        sa.Column("cancel_reason", sa.String(500)),
        _ts("created_at", False, True),
        _ts("updated_at", False, True),
        _ts("cancelled_at"),
        sa.CheckConstraint(f"status in {BOOKING_STATES}", name="ck_bookings_status"),
    )
    op.create_index(
        "uq_bookings_slot",
        "bookings",
        ["starts_at"],
        unique=True,
        postgresql_where=sa.text("status = 'booked'"),
    )
    op.create_index("ix_bookings_account", "bookings", ["account_id", "starts_at"])


def downgrade() -> None:
    for name in (
        "bookings",
        "booking_blocks",
        "booking_settings",
        "profile_request_events",
        "profile_requests",
        "client_help_requests",
        "client_auth_attempts",
        "client_invites",
        "client_sessions",
        "client_accounts",
    ):
        op.drop_table(name)

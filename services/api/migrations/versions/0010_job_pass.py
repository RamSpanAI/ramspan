"""a lease carries a one-job pass

A lease now comes with a random pass that only the worker holding it receives. Its progress and its result must
carry that pass, and the pass ends with the lease, so a credential taken from a GPU host is good for one running job
at most. Only the pass's sha256 is stored.

Revision ID: 0010
Revises: 0009
"""

import sqlalchemy as sa
from alembic import op

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("jobs", sa.Column("lease_pass_hash", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("jobs", "lease_pass_hash")

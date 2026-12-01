"""Remove client request id from survey responses.

Revision ID: c52e8a1f4b73
Revises: a41c2d7e9f10
"""

from alembic import op
import sqlalchemy as sa


revision = "c52e8a1f4b73"
down_revision = "a41c2d7e9f10"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("survey_responses") as batch_op:
        batch_op.drop_constraint(
            "uq_response_client_request",
            type_="unique",
        )
        batch_op.drop_column("client_request_id")


def downgrade() -> None:
    with op.batch_alter_table("survey_responses") as batch_op:
        batch_op.add_column(
            sa.Column("client_request_id", sa.String(length=36), nullable=True)
        )
        batch_op.create_unique_constraint(
            "uq_response_client_request",
            ["teacher_id", "client_request_id"],
        )

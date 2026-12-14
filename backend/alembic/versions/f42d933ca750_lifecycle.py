"""Teacher archive and individual response withdrawal."""

from alembic import op
import sqlalchemy as sa

revision = "f42d933ca750"
down_revision = "d61b74ac203e"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    if bind.dialect.name == "sqlite" and not bind.connection.driver_connection.in_transaction:
        bind.exec_driver_sql("BEGIN IMMEDIATE")
    op.add_column("teachers", sa.Column("archive_reason", sa.String(100)))
    op.add_column("survey_responses", sa.Column("withdrawn_at", sa.DateTime(timezone=True)))
    op.add_column("survey_responses", sa.Column("consent_revoked_at", sa.DateTime(timezone=True)))


def downgrade():
    if op.get_bind().execute(sa.text(
        "SELECT 1 FROM survey_responses WHERE withdrawn_at IS NOT NULL OR consent_revoked_at IS NOT NULL "
        "UNION ALL SELECT 1 FROM teachers WHERE archive_reason IS NOT NULL LIMIT 1"
    )).first():
        raise RuntimeError("Нельзя удалить историю отзывов и архивирования")
    op.drop_column("survey_responses", "consent_revoked_at")
    op.drop_column("survey_responses", "withdrawn_at")
    op.drop_column("teachers", "archive_reason")

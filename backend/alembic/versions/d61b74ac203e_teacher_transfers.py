"""Preserve each school profile and allow only one current workplace."""
from alembic import op
import sqlalchemy as sa

revision = "d61b74ac203e"
down_revision = "c52e8a1f4b73"
branch_labels = None
depends_on = None


def upgrade():
    # SQLite's legacy driver does not start a transaction for DDL by default.
    bind = op.get_bind()
    if bind.dialect.name == "sqlite" and not bind.connection.driver_connection.in_transaction:
        bind.exec_driver_sql("BEGIN IMMEDIATE")
    with op.batch_alter_table("teachers") as batch:
        batch.drop_constraint("uq_teacher_user", type_="unique")
        batch.create_unique_constraint("uq_teacher_school_user", ["school_id", "user_id"])
        batch.add_column(sa.Column("started_on", sa.Date()))
        batch.add_column(sa.Column("ended_on", sa.Date()))
        batch.add_column(sa.Column("previous_periods", sa.JSON(), nullable=False, server_default="[]"))
    op.create_index("uq_teacher_active_user", "teachers", ["user_id"], unique=True,
                    sqlite_where=sa.text("is_active = 1"), postgresql_where=sa.text("is_active"))


def downgrade():
    if op.get_bind().execute(sa.text(
        "SELECT 1 FROM teachers WHERE ended_on IS NOT NULL OR started_on IS NOT NULL LIMIT 1"
    )).first():
        raise RuntimeError("Нельзя удалить данные о переводах. Используйте резервную копию.")
    op.drop_index("uq_teacher_active_user", table_name="teachers")
    with op.batch_alter_table("teachers") as batch:
        batch.drop_constraint("uq_teacher_school_user", type_="unique")
        batch.create_unique_constraint("uq_teacher_user", ["user_id"])
        batch.drop_column("previous_periods")
        batch.drop_column("ended_on")
        batch.drop_column("started_on")

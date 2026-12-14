"""Reserve a teacher's next workplace until the scheduled return."""

from alembic import op
import sqlalchemy as sa

revision = "ac68d71a921c"
down_revision = "f42d933ca750"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    if bind.dialect.name == "sqlite" and not bind.connection.driver_connection.in_transaction:
        bind.exec_driver_sql("BEGIN IMMEDIATE")
    op.add_column("teachers", sa.Column("restore_on", sa.Date()))
    op.create_index("ix_teachers_restore_on", "teachers", ["restore_on"])
    op.drop_index("uq_teacher_active_user", table_name="teachers")
    op.create_index("uq_teacher_active_user", "teachers", ["user_id"], unique=True,
                    sqlite_where=sa.text("is_active = 1 OR restore_on IS NOT NULL"),
                    postgresql_where=sa.text("is_active OR restore_on IS NOT NULL"))


def downgrade():
    if op.get_bind().execute(sa.text("SELECT 1 FROM teachers WHERE restore_on IS NOT NULL LIMIT 1")).first():
        raise RuntimeError("Сначала отмените запланированные восстановления")
    op.drop_index("uq_teacher_active_user", table_name="teachers")
    op.create_index("uq_teacher_active_user", "teachers", ["user_id"], unique=True,
                    sqlite_where=sa.text("is_active = 1"), postgresql_where=sa.text("is_active"))
    op.drop_index("ix_teachers_restore_on", table_name="teachers")
    op.drop_column("teachers", "restore_on")

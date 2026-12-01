"""Add estimated completion time to survey templates.

Revision ID: a41c2d7e9f10
Revises: b378296dcbbf
"""

from alembic import op
import sqlalchemy as sa


revision = "a41c2d7e9f10"
down_revision = "b378296dcbbf"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "survey_templates",
        sa.Column("estimated_minutes", sa.Integer(), nullable=True),
    )

    survey_templates = sa.table(
        "survey_templates",
        sa.column("id", sa.String(length=36)),
        sa.column("definition_jsonb", sa.JSON()),
        sa.column("estimated_minutes", sa.Integer()),
    )
    connection = op.get_bind()
    templates = connection.execute(
        sa.select(
            survey_templates.c.id,
            survey_templates.c.definition_jsonb,
        )
    ).mappings()

    for template in templates:
        definition = template["definition_jsonb"] or {}
        estimated_minutes = definition.get("estimated_minutes")
        if (
            isinstance(estimated_minutes, bool)
            or not isinstance(estimated_minutes, int)
            or estimated_minutes <= 0
        ):
            raise ValueError(
                "survey_templates.definition_jsonb must contain a positive "
                "integer estimated_minutes"
            )
        connection.execute(
            survey_templates.update()
            .where(survey_templates.c.id == template["id"])
            .values(estimated_minutes=estimated_minutes)
        )

    with op.batch_alter_table("survey_templates") as batch_op:
        batch_op.alter_column(
            "estimated_minutes",
            existing_type=sa.Integer(),
            nullable=False,
        )


def downgrade() -> None:
    with op.batch_alter_table("survey_templates") as batch_op:
        batch_op.drop_column("estimated_minutes")

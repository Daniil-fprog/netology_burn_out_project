"""Populate required reference data after database migrations."""

from sqlalchemy.orm import Session

from app.db.database import SessionLocal
from app.db.seed import seed_admin_user, seed_roles, seed_work_types
from app.services.survey_service import seed_surveys


def seed_database(db: Session) -> dict:
    """Idempotently populate roles, work types, admin and survey templates."""

    seed_roles(db)
    seed_work_types(db)
    admin = seed_admin_user(db)
    surveys = seed_surveys(db)
    return {
        "admin_user_id": admin.id,
        "survey_templates_created": surveys["created"],
    }


def main() -> None:
    db = SessionLocal()
    try:
        print(seed_database(db))
    finally:
        db.close()


if __name__ == "__main__":
    main()

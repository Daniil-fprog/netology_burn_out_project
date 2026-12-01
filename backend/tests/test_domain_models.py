"""Focused checks for the normalized teacher-domain data contract."""

from datetime import date
from decimal import Decimal

import pytest
from pydantic import ValidationError

from app.core.enum import DayType, RoleCode, SurveyCadence, WorkLocation
from app.db.database import Base
from app.models import RoleModel, SurveyTemplateModel, WorkTypeModel
from app.scripts.seed_database import seed_database
from app.schemas.work_type import WorkTypeCreate
from app.schemas.survey import SurveyResponseRequest
from app.schemas.workload import ActualWorkEntryCreate, DailyWorkLogCreate
from app.services.survey_service import calculate_survey_period


def test_required_domain_tables_are_registered():
    expected = {
        "users", "roles", "user_roles", "schools", "teachers",
        "user_school_access", "workload_types", "workload_daily_logs",
        "workload_actual_entries", "survey_templates", "survey_questions",
        "survey_responses", "survey_answers", "survey_nlp_analyses",
        "audit_events",
    }
    assert set(Base.metadata.tables) == expected
    assert "permissions" not in Base.metadata.tables
    assert "role_permissions" not in Base.metadata.tables
    assert "survey_export_jobs" not in Base.metadata.tables
    assert "survey_ml_labels" not in Base.metadata.tables
    assert "survey_consents" not in Base.metadata.tables


def test_database_seed_is_idempotent(db_session):
    first = seed_database(db_session)
    second = seed_database(db_session)

    assert first["survey_templates_created"] == 3
    assert second["survey_templates_created"] == 0
    assert db_session.query(RoleModel).count() == len(RoleCode)
    assert db_session.query(WorkTypeModel).count() == 9
    assert db_session.query(SurveyTemplateModel).count() == 3


def test_school_assignment_does_not_duplicate_role_or_teacher_link():
    columns = set(Base.metadata.tables["user_school_access"].columns.keys())
    assert "role" not in columns
    assert "teacher_id" not in columns
    assert {"user_id", "school_id"} <= columns
    assert "can_read_comments" not in columns
    assert "can_export_research" not in columns


def test_role_codes_match_specification():
    assert {role.value for role in RoleCode} == {
        "teacher", "director", "head", "group_head", "system_admin",
    }


def test_work_type_has_no_persistence_unit_fields():
    columns = set(Base.metadata.tables["workload_types"].columns)
    assert "default_unit" not in columns
    assert "allowed_units" not in columns
    work_type = WorkTypeCreate(
        code="lessons",
        name="Проведение уроков",
        category_group="teaching",
    )
    assert "default_unit" not in work_type.model_dump()
    assert "allowed_units" not in work_type.model_dump()


def test_daily_actual_total_cannot_exceed_24_hours():
    entries = [
        ActualWorkEntryCreate(
            work_type_id="work-type-id",
            duration_hours=Decimal("20"),
            location=WorkLocation.SCHOOL,
        ),
        ActualWorkEntryCreate(
            work_type_id="work-type-id",
            duration_hours=Decimal("5"),
            location=WorkLocation.HOME,
        ),
    ]
    with pytest.raises(ValidationError):
        DailyWorkLogCreate(
            teacher_id="teacher-id", work_date=date(2026, 11, 6),
            day_type=DayType.SCHOOL_DAY, entries=entries,
        )


def test_daily_actual_accepts_only_clock_duration_hours():
    entry = ActualWorkEntryCreate(
        work_type_id="lessons",
        duration_hours=Decimal("2.5"),
        location=WorkLocation.SCHOOL,
    )
    assert entry.duration_hours == Decimal("2.5")

    with pytest.raises(ValidationError):
        ActualWorkEntryCreate(
            work_type_id="lessons",
            duration=Decimal("2"),
            unit="teaching_hour",
            location=WorkLocation.SCHOOL,
        )


def test_survey_creation_requires_embedded_consent():
    with pytest.raises(ValidationError):
        SurveyResponseRequest(
            survey_code="daily_checkin",
            consent_given=False,
            answers={"fatigue_score": 3},
        )


def test_survey_creation_rejects_client_supplied_dates():
    with pytest.raises(ValidationError):
        SurveyResponseRequest(
            survey_code="daily_checkin",
            assessment_date=date(2026, 11, 18),
            consent_given=True,
            answers={"fatigue_score": 3},
        )


def test_survey_creation_rejects_client_request_id():
    with pytest.raises(ValidationError):
        SurveyResponseRequest(
            survey_code="daily_checkin",
            client_request_id="99063ffc-20c7-41bb-93c0-290eaf803c3c",
            consent_given=True,
            answers={"fatigue_score": 3},
        )


def test_survey_period_is_calculated_from_cadence_and_current_date():
    assessment_date = date(2026, 12, 3)

    assert calculate_survey_period(
        SurveyCadence.DAILY,
        assessment_date,
    ) == (date(2026, 12, 3), date(2026, 12, 3))
    assert calculate_survey_period(
        SurveyCadence.WEEKLY,
        assessment_date,
    ) == (date(2026, 11, 30), date(2026, 12, 6))
    assert calculate_survey_period(
        SurveyCadence.MONTHLY,
        assessment_date,
    ) == (date(2026, 12, 1), date(2026, 12, 31))

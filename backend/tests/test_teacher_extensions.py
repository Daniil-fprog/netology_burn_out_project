from datetime import date, datetime, timezone
from decimal import Decimal
from types import SimpleNamespace
import time

from app.core.enum import (
    AuditAction,
    AuditEntityType,
    DailyLogStatus,
    RoleCode,
    SurveyNLPAnalysisStatus,
    SurveyQuestionType,
    SurveyResponseStatus,
    SurveySource,
    SurveyTemplateStatus,
    WorkLocation,
    WorkTypeCode,
)
from app.models import (
    AuditEventModel,
    RoleModel,
    SchoolModel,
    TeacherModel,
    UserRoleModel,
    UserSchoolAccessModel,
    WorkTypeModel,
)
from app.models.survey import (
    SurveyNLPAnalysisModel,
    SurveyQuestionModel,
    SurveyResponseModel,
    SurveyTemplateModel,
)
from app.services.survey_service import seed_surveys, validate_answers
from app.services import text_analysis_service
from app.services.text_analysis_service import process_text_analysis_task
from app.services.workload_analytic_service import pseudo, safe_cell
from app.services.workload_service import total


def test_seed_is_idempotent_and_has_31_questions(db_session):
    assert seed_surveys(db_session)["created"] == 3
    assert seed_surveys(db_session)["created"] == 0
    assert db_session.query(SurveyTemplateModel).count() == 3
    assert db_session.query(SurveyQuestionModel).count() == 31
    assert {
        template.code: template.estimated_minutes
        for template in db_session.query(SurveyTemplateModel).all()
    } == {
        "daily_checkin": 2,
        "weekly_reflection": 4,
        "monthly_wellbeing": 5,
    }


def test_workload_total_keeps_missingness():
    entries = [
        SimpleNamespace(duration_hours=Decimal("4.15")),
        SimpleNamespace(duration_hours=Decimal("1.06")),
        SimpleNamespace(duration_hours=Decimal("0.69")),
    ]
    assert total(entries) == Decimal("5.90")


def test_completion_period_starts_from_teacher_creation_date(
    client,
    db_session,
    test_user,
    auth_headers,
):
    role = RoleModel(code=RoleCode.TEACHER, name=RoleCode.TEACHER)
    school = SchoolModel(name="Школа нового преподавателя")
    db_session.add_all([role, school])
    db_session.flush()
    db_session.add_all(
        [
            UserRoleModel(user_id=test_user.id, role_id=role.id),
            UserSchoolAccessModel(user_id=test_user.id, school_id=school.id),
        ]
    )
    teacher = TeacherModel(
        school_id=school.id,
        user_id=test_user.id,
        external_id="new-teacher",
        full_name=test_user.name,
        subject="Математика",
        created_at=datetime(2026, 12, 3, 12, tzinfo=timezone.utc),
    )
    db_session.add(teacher)
    db_session.commit()
    seed_surveys(db_session)
    template = db_session.query(SurveyTemplateModel).filter_by(
        code="daily_checkin",
        version="1.0.0",
    ).one()
    db_session.add_all(
        [
            SurveyResponseModel(
                school_id=school.id,
                teacher_id=teacher.id,
                template_id=template.id,
                cadence=template.cadence,
                assessment_date=date(2026, 12, 2),
                period_start=date(2026, 12, 2),
                period_end=date(2026, 12, 2),
                comment_reference_date=date(2026, 12, 2),
                status=SurveyResponseStatus.APPROVED,
                source=SurveySource.WEB_FORM,
                consent_given=True,
            ),
            SurveyResponseModel(
                school_id=school.id,
                teacher_id=teacher.id,
                template_id=template.id,
                cadence=template.cadence,
                assessment_date=date(2026, 12, 4),
                period_start=date(2026, 12, 4),
                period_end=date(2026, 12, 4),
                comment_reference_date=date(2026, 12, 4),
                status=SurveyResponseStatus.APPROVED,
                source=SurveySource.WEB_FORM,
                consent_given=True,
            ),
        ]
    )
    db_session.commit()

    response = client.get(
        f"/api/v1/schools/{school.id}/survey-analytics/completion",
        headers=auth_headers,
        params={"date_from": "2026-11-01", "date_to": "2026-12-10"},
    )

    assert response.status_code == 200
    result = response.json()["items"][0]
    assert result["by_cadence"] == {
        "daily": 1,
        "weekly": 0,
        "monthly": 0,
    }
    assert result["completed"] == 1
    assert result["expected"] == {"daily": 6, "weekly": 2, "monthly": 1}
    assert "completion_rate" not in result

    before_creation = client.get(
        f"/api/v1/schools/{school.id}/survey-analytics/completion",
        headers=auth_headers,
        params={"date_from": "2026-11-01", "date_to": "2026-12-01"},
    )

    assert before_creation.status_code == 200
    before_creation_result = before_creation.json()["items"][0]
    assert before_creation_result["completed"] == 0
    assert before_creation_result["expected"] == {"daily": 0, "weekly": 0, "monthly": 0}


def test_analytic_helpers_pseudonymize_and_protect_spreadsheet_cells():
    assert pseudo("teacher-1") == pseudo("teacher-1")
    assert len(pseudo("teacher-1")) == 24
    assert pseudo("teacher-1") != pseudo("teacher-2")
    assert safe_cell(" =SUM(A1:A2)") == "' =SUM(A1:A2)"
    assert safe_cell("обычный текст") == "обычный текст"
    assert safe_cell(3) == 3


def test_text_analysis_task_is_enqueued_in_redis(monkeypatch):
    calls = []

    class FakeRedis:
        def eval(self, script, key_count, queued_set, queue_name, analysis_id):
            calls.append(
                {
                    "script": script,
                    "key_count": key_count,
                    "queued_set": queued_set,
                    "queue_name": queue_name,
                    "analysis_id": analysis_id,
                }
            )
            return 1

    monkeypatch.setattr(text_analysis_service, "NLP_QUEUE_NAME", "survey-nlp")
    monkeypatch.setattr(text_analysis_service, "get_redis_client", FakeRedis)

    assert text_analysis_service.enqueue_text_analysis("analysis-1") is True
    assert calls[0]["queued_set"] == "survey-nlp:queued"
    assert calls[0]["queue_name"] == "survey-nlp"
    assert calls[0]["analysis_id"] == "analysis-1"


def test_survey_response_approve_and_admin_deactivate(
    client, db_session, test_user, auth_headers, monkeypatch, other_user
):
    assessment_date = date(2026, 11, 18)
    monkeypatch.setattr(
        "app.api.routers.surveys.current_local_date",
        lambda: assessment_date,
    )
    monkeypatch.setattr(
        "app.api.routers.surveys.enqueue_text_analysis",
        lambda analysis_id: process_text_analysis_task(
            analysis_id,
            db_session.get_bind(),
        ),
    )
    monkeypatch.setattr(
        "app.services.text_analysis_service.translate_to_english",
        lambda text: "I feel calm and productive today",
    )
    monkeypatch.setattr(
        "app.services.text_analysis_service.predict_sentiment",
        lambda text: {
            "sentiment_label": "positive",
            "sentiment_score": 82,
            "model_confidence": 74,
        },
    )
    role = RoleModel(code=RoleCode.TEACHER, name=RoleCode.TEACHER)
    school = SchoolModel(name="Школа с опросами")
    db_session.add_all([role, school])
    db_session.flush()
    db_session.add_all(
        [
            UserRoleModel(user_id=test_user.id, role_id=role.id),
            UserSchoolAccessModel(user_id=test_user.id, school_id=school.id),
        ]
    )
    teacher = TeacherModel(
        school_id=school.id,
        user_id=test_user.id,
        external_id="survey-teacher",
        full_name=test_user.name,
        subject="Математика",
    )
    db_session.add(teacher)
    db_session.commit()
    seed_surveys(db_session)

    weekly_template = db_session.query(SurveyTemplateModel).filter_by(
        code="weekly_reflection"
    ).one()
    weekly_template.status = SurveyTemplateStatus.DRAFT
    db_session.commit()

    available_surveys = client.get(
        f"/api/v1/schools/{school.id}/surveys",
        headers=auth_headers,
    )
    assert available_surveys.status_code == 200
    assert {
        template["code"] for template in available_surveys.json()
    } == {"daily_checkin"}
    catalog = client.get(f"/api/v1/schools/{school.id}/surveys?catalog=true", headers=auth_headers)
    assert {t["code"] for t in catalog.json()} == {"daily_checkin", "monthly_wellbeing"}
    assert client.get(
        f"/api/v1/schools/{school.id}/surveys/weekly_reflection",
        headers=auth_headers,
    ).status_code == 404
    assert client.get(
        f"/api/v1/schools/{school.id}/surveys/weekly_reflection/versions/1.0.0",
        headers=auth_headers,
    ).status_code == 404

    weekly_template.status = SurveyTemplateStatus.PUBLISHED
    db_session.commit()

    template = db_session.query(SurveyTemplateModel).filter_by(
        code="daily_checkin", version="1.0.0"
    ).one()
    questions = (
        db_session.query(SurveyQuestionModel)
        .filter_by(template_id=template.id)
        .order_by(SurveyQuestionModel.position)
        .all()
    )
    answers = {}
    for question in questions:
        if question.type == SurveyQuestionType.INTEGER_SCALE:
            answers[question.code] = question.settings_jsonb.get("min", 1)
        elif question.type == SurveyQuestionType.SINGLE_CHOICE:
            answers[question.code] = question.settings_jsonb["options"][0]["value"]
        elif question.type == SurveyQuestionType.LONG_TEXT:
            minimum = question.settings_jsonb.get("min_length", 1)
            answers[question.code] = "Т" * max(minimum, 1)

    payload = {
        "survey_code": "daily_checkin",
        "survey_version": "1.0.0",
        "consent_given": True,
        "answers": {"fatigue_score": 3},
    }
    create_with_incomplete_answers = client.post(
        f"/api/v1/schools/{school.id}/survey-responses",
        headers=auth_headers,
        json=payload,
    )
    assert create_with_incomplete_answers.status_code == 422

    payload["answers"] = answers
    payload["consent_given"] = False
    create_without_consent = client.post(
        f"/api/v1/schools/{school.id}/survey-responses",
        headers=auth_headers,
        json=payload,
    )
    assert create_without_consent.status_code == 422

    payload["consent_given"] = True
    create_response = client.post(
        f"/api/v1/schools/{school.id}/survey-responses",
        headers=auth_headers,
        json=payload,
    )
    assert create_response.status_code == 201
    response_id = create_response.json()["id"]
    assert create_response.json()["status"] == SurveyResponseStatus.DRAFT
    assert create_response.json()["assessment_date"] == "2026-11-18"
    assert create_response.json()["period_start"] == "2026-11-18"
    assert create_response.json()["period_end"] == "2026-11-18"
    assert create_response.json()["comment_reference_date"] == "2026-11-18"
    assert create_response.json()["consent_given"] is True
    assert create_response.json()["consented_at"] is not None
    assert create_response.json()["approved_at"] is None
    assert create_response.json()["lock_version"] == 1
    queued_analysis = create_response.json()["text_analyses"][0]
    assert queued_analysis["question_code"] == "today_workload_feeling"
    assert queued_analysis["status"] in {
        SurveyNLPAnalysisStatus.PENDING,
        SurveyNLPAnalysisStatus.PROCESSING,
        SurveyNLPAnalysisStatus.COMPLETED,
    }

    deadline = time.monotonic() + 2
    while time.monotonic() < deadline:
        db_session.expire_all()
        stored_analysis = db_session.get(
            SurveyNLPAnalysisModel, queued_analysis["id"]
        )
        if stored_analysis.status == SurveyNLPAnalysisStatus.COMPLETED:
            break
        time.sleep(0.01)
    assert stored_analysis.status == SurveyNLPAnalysisStatus.COMPLETED
    assert stored_analysis.result_jsonb == {
        "sentiment_label": "positive",
        "sentiment_score": 82,
        "model_confidence": 74,
    }
    assert stored_analysis.analyzed_at is not None
    original_updated_at = create_response.json()["updated_at"]

    reversed_response_period = client.get(
        f"/api/v1/schools/{school.id}/survey-responses",
        headers=auth_headers,
        params={"date_from": "2026-11-19", "date_to": "2026-11-18"},
    )
    assert reversed_response_period.status_code == 422

    corrected_comment = "Сегодня нагрузка ощущалась спокойнее"
    corrected_answers = {
        **answers,
        "fatigue_score": 2,
        "today_workload_feeling": corrected_comment,
    }
    correction_response = client.post(
        f"/api/v1/schools/{school.id}/survey-responses/{response_id}/corrections",
        headers=auth_headers,
        json={
            "description": "Исправлена оценка усталости",
            "answers": {
                "fatigue_score": 2,
                "today_workload_feeling": corrected_comment,
            },
        },
    )
    assert correction_response.status_code == 200
    corrected = correction_response.json()
    assert corrected["answers"] == corrected_answers
    assert corrected["lock_version"] == 2
    assert corrected["updated_at"] != original_updated_at

    deadline = time.monotonic() + 2
    while time.monotonic() < deadline:
        db_session.expire_all()
        current_analysis = (
            db_session.query(SurveyNLPAnalysisModel)
            .filter_by(response_id=response_id, stale=False)
            .one()
        )
        if current_analysis.status == SurveyNLPAnalysisStatus.COMPLETED:
            break
        time.sleep(0.01)
    assert current_analysis.status == SurveyNLPAnalysisStatus.COMPLETED

    correction_audit = db_session.query(AuditEventModel).filter_by(
        entity_type=AuditEntityType.SURVEY_RESPONSE,
        entity_id=response_id,
        action=AuditAction.CORRECT,
    ).one()
    assert correction_audit.changes == {
        "description": "Исправлена оценка усталости",
        "answer_codes": ["fatigue_score", "today_workload_feeling"],
    }
    analyses = db_session.query(SurveyNLPAnalysisModel).filter_by(
        response_id=response_id
    ).order_by(SurveyNLPAnalysisModel.created_at).all()
    assert len(analyses) == 2
    assert analyses[0].stale is True
    assert analyses[1].stale is False

    # Approve only changes the status; answers were saved atomically during creation.
    approve_response = client.post(
        f"/api/v1/schools/{school.id}/survey-responses/{response_id}/approve",
        headers=auth_headers,
        json={"status": SurveyResponseStatus.APPROVED.value},
    )
    assert approve_response.status_code == 200
    approved = approve_response.json()
    assert approved["status"] == SurveyResponseStatus.APPROVED
    assert approved["consent_given"] is True
    assert approved["approved_at"] is not None
    assert approved["answers"] == corrected_answers

    forbidden_correction = client.post(
        f"/api/v1/schools/{school.id}/survey-responses/{response_id}/corrections",
        headers=auth_headers,
        json={
            "description": "Попытка изменить подтверждённый опрос",
            "answers": {"fatigue_score": 3},
        },
    )
    assert forbidden_correction.status_code == 409

    forbidden_deactivation = client.post(
        f"/api/v1/schools/{school.id}/survey-responses/{response_id}/approve",
        headers=auth_headers,
        json={"status": SurveyResponseStatus.DEACTIVATED.value},
    )
    assert forbidden_deactivation.status_code == 403

    admin_role = RoleModel(
        code=RoleCode.SYSTEM_ADMIN,
        name=RoleCode.SYSTEM_ADMIN,
    )
    db_session.add(admin_role)
    db_session.flush()
    db_session.add(UserRoleModel(user_id=test_user.id, role_id=admin_role.id))
    db_session.commit()

    db_session.add(UserRoleModel(user_id=other_user.id, role_id=admin_role.id))
    db_session.commit()
    token = client.post(
        "/api/v1/users/login", json={"login": other_user.login, "password": "otherpass123"}
    ).json()["access_token"]
    admin_headers = {"Authorization": f"Bearer {token}"}
    root = f"/api/v1/schools/{school.id}"
    detail = f"{root}/survey-responses/{response_id}"

    def assert_private(data):
        assert "today_workload_feeling" not in data["answers"]
        assert data["text_analyses"] == []
        assert data["answers"]["main_overload_source"] == "teaching"

    assert_private(client.get(detail, headers=admin_headers).json())
    assert_private(client.get(f"{root}/survey-responses", headers=admin_headers).json()["items"][0])
    combined = client.get(
        f"{root}/teachers/{teacher.id}/workload-and-wellbeing",
        headers=admin_headers,
        params={"date_from": "2026-11-18", "date_to": "2026-11-18"},
    )
    assert combined.json()[0]["workload"] is None
    assert_private(combined.json()[0]["surveys"][0])
    own = client.get(detail, headers=auth_headers).json()
    assert own["text_analyses"]
    assert own["answers"] == corrected_answers

    reversed_export_period = client.get(
        f"/api/v1/schools/{school.id}/surveys/exports",
        headers=auth_headers,
        params={"date_from": "2026-11-19", "date_to": "2026-11-18"},
    )
    assert reversed_export_period.status_code == 422

    export_response = client.get(
        f"/api/v1/schools/{school.id}/surveys/exports",
        headers=auth_headers,
        params={
            "format": "json",
            "date_from": "2026-11-18",
            "date_to": "2026-11-18",
        },
    )
    assert export_response.status_code == 200
    exported_rows = export_response.json()
    assert len(exported_rows) == 1
    assert "today_workload_feeling" not in exported_rows[0]
    assert exported_rows[0]["main_overload_source"] == "teaching"

    deactivate_response = client.post(
        f"/api/v1/schools/{school.id}/survey-responses/{response_id}/approve",
        headers=admin_headers,
        json={"status": SurveyResponseStatus.DEACTIVATED.value},
    )
    assert deactivate_response.status_code == 200
    assert deactivate_response.json()["status"] == SurveyResponseStatus.DEACTIVATED

    assert_private(deactivate_response.json())
    repeated = client.post(
        f"{detail}/approve", headers=admin_headers, json={"status": "deactivated"}
    )
    assert_private(repeated.json())

    correction_after_deactivation = client.post(
        f"/api/v1/schools/{school.id}/survey-responses/{response_id}/corrections",
        headers=auth_headers,
        json={
            "description": "Попытка изменить деактивированный опрос",
            "answers": {"fatigue_score": 3},
        },
    )
    assert correction_after_deactivation.status_code == 409
    assert correction_after_deactivation.json()["detail"] == (
        "Исправлять можно только черновик опроса"
    )

    stored = db_session.query(SurveyResponseModel).filter_by(id=response_id).one()
    assert stored.status == SurveyResponseStatus.DEACTIVATED
    audit = db_session.query(AuditEventModel).filter_by(
        entity_type=AuditEntityType.SURVEY_RESPONSE,
        entity_id=response_id,
        action=AuditAction.DEACTIVATE,
    ).one()
    assert audit.changes["status"] == SurveyResponseStatus.DEACTIVATED


def test_daily_workload_returns_one_date_or_period_report(
    client, db_session, test_user, auth_headers
):
    role = RoleModel(code=RoleCode.TEACHER, name=RoleCode.TEACHER)
    school = SchoolModel(name="Школа с дневной нагрузкой")
    work_type = WorkTypeModel(
        code=WorkTypeCode.LESSONS,
        name="Уроки",
        category_group="teaching",
        complexity_weight=0.5,
    )
    db_session.add_all([role, school, work_type])
    db_session.flush()
    db_session.add_all(
        [
            UserRoleModel(user_id=test_user.id, role_id=role.id),
            UserSchoolAccessModel(user_id=test_user.id, school_id=school.id),
        ]
    )
    teacher = TeacherModel(
        school_id=school.id,
        user_id=test_user.id,
        external_id="workload-teacher",
        full_name=test_user.name,
        subject="Математика",
    )
    db_session.add(teacher)
    db_session.commit()

    create_response = client.post(
        f"/api/v1/schools/{school.id}/workload/daily",
        headers=auth_headers,
        json={
            "teacher_id": teacher.id,
            "work_date": "2026-11-21",
            "day_type": "Учебный день",
            "status": DailyLogStatus.COMPLETED.value,
            "entries": [
                {
                    "duration_hours": 3,
                    "work_type_id": work_type.id,
                    "location": WorkLocation.SCHOOL.value,
                    "comment": "Проведены уроки",
                }
            ],
        },
    )
    assert create_response.status_code == 201
    created_entry = create_response.json()["actual"]["entries"][0]
    assert created_entry["id"]
    assert created_entry["work_type_id"] == work_type.id
    assert created_entry["duration_hours"] == 3.0
    assert created_entry["location"] == WorkLocation.SCHOOL
    assert created_entry["comment"] == "Проведены уроки"

    one_day = client.get(
        f"/api/v1/schools/{school.id}/workload/daily",
        headers=auth_headers,
        params={"date_from": "2026-11-21"},
    )
    assert one_day.status_code == 200
    report = one_day.json()
    assert report["date_from"] == "2026-11-21"
    assert report["date_to"] == "2026-11-21"
    assert report["summary"] == {
        "actual_hours": 3.0,
        "weekend_hours": 3.0,
        "observed_days": 1,
        "completed_days": 1,
    }
    assert len(report["items"]) == 1
    assert report["items"][0]["actual"]["entries"] == [created_entry]

    second = client.post(
        f"/api/v1/schools/{school.id}/workload/daily",
        headers=auth_headers,
        json={
            "teacher_id": teacher.id, "work_date": "2026-11-23",
            "day_type": "Учебный день", "status": "completed",
            "entries": [
                {"duration_hours": 1, "work_type_id": work_type.id, "location": "home"},
                {"duration_hours": 2, "work_type_id": work_type.id, "location": "school"},
            ],
        },
    )
    assert second.status_code == 201
    page = client.get(
        f"/api/v1/schools/{school.id}/workload/daily", headers=auth_headers,
        params={"date_from": "2026-11-21", "date_to": "2026-11-23", "page_size": 1, "page": 2},
    ).json()
    assert page["total"] == 2
    assert [item["work_date"] for item in page["items"]] == ["2026-11-21"]
    assert page["summary"] == {
        "actual_hours": 6.0, "weekend_hours": 3.0, "observed_days": 2, "completed_days": 2
    }

    combined = client.get(
        f"/api/v1/schools/{school.id}/teachers/{teacher.id}/workload-and-wellbeing",
        headers=auth_headers,
        params={"date_from": "2026-11-21", "date_to": "2026-11-23"},
    )
    assert combined.status_code == 200
    first, last = combined.json()
    assert first["date"] == "2026-11-21"
    assert first["surveys"] == []
    assert first["workload"] == {
        "day_type": "Учебный день",
        "status": "completed",
        "source": "workload_daily_logs",
        "actual_total_hours": 3.0,
        "at_school_hours": 3.0,
        "at_home_hours": 0.0,
        "other_hours": 0.0,
        "entries": [
            {"work_type_id": work_type.id, "duration_hours": 3.0, "location": "school"}
        ],
    }
    assert last["workload"]["at_home_hours"] == second.json()["actual"]["at_home_hours"] == 1
    assert last["workload"]["at_school_hours"] == second.json()["actual"]["at_school_hours"] == 2

    reversed_period = client.get(
        f"/api/v1/schools/{school.id}/workload/daily",
        headers=auth_headers,
        params={"date_from": "2026-11-22", "date_to": "2026-11-21"},
    )
    assert reversed_period.status_code == 422

    reversed_analytics_period = client.get(
        f"/api/v1/schools/{school.id}/teachers/{teacher.id}/workload-and-wellbeing",
        headers=auth_headers,
        params={"date_from": "2026-11-22", "date_to": "2026-11-21"},
    )
    assert reversed_analytics_period.status_code == 422


def test_me_limits_schools_and_returns_roles(client, db_session, test_user, auth_headers):
    school = SchoolModel(name="Assigned")
    role = RoleModel(code=RoleCode.TEACHER, name="Teacher")
    db_session.add_all([role, school, SchoolModel(name="Other")])
    db_session.flush()
    teacher = TeacherModel(
        school_id=school.id, user_id=test_user.id, external_id="me", subject="Math"
    )
    db_session.add_all([
        teacher, UserRoleModel(user_id=test_user.id, role_id=role.id),
        UserSchoolAccessModel(user_id=test_user.id, school_id=school.id),
    ])
    db_session.commit()
    me = client.get("/api/v1/users/me", headers=auth_headers).json()
    assert me["roles"] == ["teacher"]
    assert me["schools"] == [{
        "id": school.id, "name": school.name, "external_code": None, "teacher_id": teacher.id, "archived": False, "started_on": None
    }]
    assert "password_hash" not in me


def test_expected_surveys_at_month_and_week_boundaries():
    from app.api.routers.workload_analytic import expected_surveys

    assert expected_surveys(date(2026, 1, 31), date(2026, 2, 1)) == {
        "daily": 0, "weekly": 1, "monthly": 2
    }
    assert expected_surveys(date(2026, 12, 31), date(2027, 1, 4)) == {
        "daily": 3, "weekly": 2, "monthly": 2
    }


def test_calculate_workload_by_location():
    from app.services.workload_service import calculate_workload

    entries = [
        SimpleNamespace(location="other", duration_hours=Decimal("0.15")),
        SimpleNamespace(location="other", duration_hours=Decimal("1.20")),
        SimpleNamespace(location="school", duration_hours=Decimal("2.50")),
        SimpleNamespace(location="home", duration_hours=Decimal("0.70")),
    ]
    hours = calculate_workload(entries)
    assert hours.other == Decimal("1.35")
    assert hours.total == hours.other + hours.at_home + hours.at_school == Decimal("4.55")
    assert calculate_workload([]).total == 0

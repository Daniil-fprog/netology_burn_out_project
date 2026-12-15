from datetime import date, datetime, timezone
from decimal import Decimal
from types import SimpleNamespace
import time

from sqlalchemy import text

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
    monkeypatch,
):
    monkeypatch.setattr("app.api.routers.workload_analytic.current_local_date", lambda: date(2026, 12, 14))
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
    assert result["expected"] == {"daily": 6, "weekly": 1, "monthly": 0}
    assert "completion_rate" not in result

    future_end = client.get(
        f"/api/v1/schools/{school.id}/survey-analytics/completion",
        headers=auth_headers,
        params={"date_from": "2026-12-01", "date_to": "2026-12-31"},
    )
    assert future_end.json()["items"][0]["expected"] == {"daily": 8, "weekly": 2, "monthly": 0}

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

    # A timestamp alone cannot authorize submission of an existing draft.
    draft = db_session.get(SurveyResponseModel, response_id)
    draft.consent_given = False
    db_session.commit()
    assert draft.consented_at is not None
    blocked = client.post(
        f"/api/v1/schools/{school.id}/survey-responses/{response_id}/approve",
        headers=auth_headers,
        json={"status": "approved"},
    )
    assert blocked.status_code == 409
    assert "согласия" in blocked.json()["detail"]
    db_session.refresh(draft)
    assert draft.status == SurveyResponseStatus.DRAFT
    assert draft.approved_at is None
    assert not db_session.query(AuditEventModel).filter_by(
        entity_id=response_id, action=AuditAction.APPROVE,
    ).count()

    # Legacy consent may have no recorded timestamp.
    draft.consent_given = True
    draft.consented_at = None
    db_session.commit()
    approve_response = client.post(
        f"/api/v1/schools/{school.id}/survey-responses/{response_id}/approve",
        headers=auth_headers,
        json={"status": SurveyResponseStatus.APPROVED.value},
    )
    assert approve_response.status_code == 200
    approved = approve_response.json()
    assert approved["status"] == SurveyResponseStatus.APPROVED
    assert approved["consent_given"] is True
    assert approved["consented_at"] is None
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

    from io import BytesIO
    from openpyxl import load_workbook
    from app.models.workload import ActualWorkEntryModel, DailyWorkLogModel

    work = WorkTypeModel(code="sample", name="=1+1", category_group="teaching")
    for day, status in [(15, "completed"), (16, "draft"), (17, "completed"), (18, "completed")]:
        log = DailyWorkLogModel(
            teacher_id=teacher.id, work_date=date(2026, 11, day),
            day_type="Выходной" if day == 17 else "Учебный день", status=status, comment="Скрытая запись",
            entries=[
                ActualWorkEntryModel(work_type=work, location="school", duration_hours=4),
                ActualWorkEntryModel(work_type=work, location="home", duration_hours=1.5),
            ],
        )
        db_session.add(log)
    db_session.commit()
    report = client.get(
        f"{root}/surveys/exports", headers=admin_headers,
        params={"format": "xlsx", "date_from": "2026-11-16", "date_to": "2026-11-18"},
    )
    assert report.status_code == 200
    from urllib.parse import unquote
    assert unquote(report.headers["content-disposition"]).endswith(
        "Отчет_Школа_с_опросами_16.11.2026_18.11.2026.xlsx"
    )
    book = load_workbook(BytesIO(report.content))
    assert book["Сводка"]["C6"].value == 11
    assert book["Сводка"]["O11"].value == "Мало данных для оценки"
    daily = book["Ежедневные"]
    assert daily.max_row == 7
    for name in ("Еженедельные", "Ежемесячные", "Реестр анкет"):
        assert "Тип дня" not in [cell.value for cell in book[name][5]]
    assert [cell.value for cell in daily[5][2:7]] == [
        "Тип дня", "Код педагога", "Школа", "Согласие", "Версия опроса"
    ]
    assert daily.auto_filter.ref.startswith("B5:")
    assert daily["C6"].value == "Выходной"
    assert daily["C7"].value == "Рабочий день"
    assert daily["G6"].value is None
    assert daily["G7"].value == exported_rows[0]["survey_version"]
    assert daily["F6"].value == "Нет анкеты"
    assert daily["F7"].value == "Да"
    assert daily["E6"].value == daily["E7"].value == school.name
    assert daily["L6"].value == "Нет"
    assert daily["M6"].value is None
    assert daily["B7"].value.date() == date(2026, 11, 18)
    assert daily["D7"].value == exported_rows[0]["teacher_key"]
    assert [cell.value for cell in daily[7][7:11]] == [5.5, 4, 1.5, 0]
    assert daily["M7"].value == corrected_answers["fatigue_score"]
    assert "Уроки" in [cell.value for cell in daily[7]]
    work_sheet = book["Виды работ"]
    assert work_sheet["C5"].data_type == "s"
    assert work_sheet["C5"].value == "=1+1"
    assert work_sheet["B7"].value == daily["D7"].value
    assert [cell.value for cell in work_sheet[7][2:5]] == [8, 3, 11]
    assert [cell.value for cell in work_sheet[7][5:8]] == [11, 7.2, 3.8]
    assert round(work_sheet["I7"].value * 100, 2) == 52.78
    assert work_sheet["J6"].value == "Пропущено дней"
    assert work_sheet["J7"].value == work_sheet["J8"].value == 1
    assert work_sheet["K7"].value == "Выше ориентира"
    assert [c.value for c in book["Сводка"][11][7:10]] == [
        work_sheet["H7"].value, work_sheet["I7"].value, work_sheet["K7"].value
    ]
    contents = str([row for ws in book for row in ws.values])
    assert "Скрытая запись" not in contents
    assert corrected_answers["today_workload_feeling"] not in contents
    assert teacher.id not in contents

    deactivate_response = client.post(
        f"/api/v1/schools/{school.id}/survey-responses/{response_id}/approve",
        headers=admin_headers,
        json={"status": SurveyResponseStatus.DEACTIVATED.value},
    )
    assert deactivate_response.status_code == 200
    assert deactivate_response.json()["status"] == SurveyResponseStatus.DEACTIVATED

    filters = {"teacher_id": teacher.id, "survey_code": exported_rows[0]["survey_code"]}
    url = f"{root}/surveys/exports"
    def export(fmt, **params):
        return client.get(url, headers=admin_headers, params={"format": fmt, **filters, **params})

    assert export("json").json() == []
    assert export("json", status="invalid").status_code == 422
    assert export("json", teacher_id="unknown").status_code == 404
    assert export("json", status="deactivated", survey_code="weekly_reflection").json() == []
    filtered = export("json", status="deactivated").json()
    assert len(filtered) == 1 and filtered[0]["status"] == "deactivated"
    assert "today_workload_feeling" not in filtered[0]
    import csv
    from io import StringIO

    def read_csv(status):
        raw = export("csv", status=status).content.decode("utf-8-sig")
        return list(csv.DictReader(StringIO(raw), delimiter=";"))

    rows = read_csv("deactivated")
    assert len(rows) == 1 and read_csv("draft") == []
    row = rows[0]
    assert list(row)[:2] == ["Время отправки", "Код педагога"]
    assert row["Время отправки"] and "№ педагога" not in row
    assert row["Согласие дано"] == "Да" and row["Статус"] == "Деактивирована"
    assert row["Главный источник перегрузки"] == "Уроки"
    assert row["Код педагога"] == exported_rows[0]["teacher_key"]
    assert row["Усталость за сегодня"] == str(corrected_answers["fatigue_score"])
    assert "Как вы ощущали сегодняшнюю рабочую нагрузку?" not in row
    report = export("json", status="deactivated", layout="report").json()[0]
    assert list(report) == list(row) and report["Код педагога"] == row["Код педагога"]
    assert report["Главный источник перегрузки"] == "Уроки"
    assert response_id in export("csv", status="deactivated", layout="raw").text
    filtered_book = load_workbook(BytesIO(export("xlsx", status="deactivated").content))
    assert "Еженедельные" not in filtered_book.sheetnames
    assert filtered_book["Ежедневные"].max_row == 6
    assert filtered_book["Ежедневные"]["L6"].value == "Деактивирована"
    assert filtered_book["Реестр анкет"]["L6"].value == "Деактивирована"
    empty = load_workbook(BytesIO(export("xlsx", status="draft").content))
    assert empty["Сводка"]["B6"].value == 0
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
    assert report["reference_settings"] == {
        "hours_per_day": 7.2,
        "excluded_day_types": ["Выходной", "Отпуск", "Больничный"],
    }
    assert report["comparison"] == report["items"][0]["comparison"] == {
        "hours": 3, "reference": 0, "delta": 3, "ratio": None, "label": "Выше ориентира"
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
    assert page["comparison"] == {
        "hours": 6, "reference": 7.2, "delta": -1.2, "ratio": -1 / 6, "label": "Ниже ориентира"
    }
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

    daily_url = f"/api/v1/schools/{school.id}/workload/daily"
    actual = report["items"][0]["actual"]
    url = f"{daily_url}/{actual['id']}"
    version = actual["version"]
    assert version == create_response.json()["actual"]["version"]
    headers = {**auth_headers, "If-Match": f'"{version}"'}
    saved = client.patch(url, headers=headers, json={"status": "draft", "comment": "Первое окно"})
    assert saved.status_code == 200
    draft_version = saved.json()["actual"]["version"]
    assert draft_version != version
    conflict = client.patch(url, headers=headers, json={"comment": "Второе окно", "entries": []})
    assert conflict.status_code == 409
    latest = client.get(daily_url, headers=auth_headers, params={"date_from": "2026-11-21"})
    assert latest.json()["items"][0]["actual"] == saved.json()["actual"]

    headers["If-Match"] = draft_version
    cleared = client.patch(url, headers=headers, json={"entries": []})
    assert cleared.status_code == 200
    assert cleared.json()["actual"]["version"] != draft_version
    assert not cleared.json()["actual"]["entries"]
    assert client.patch(url, headers=headers, json={"comment": "Правка"}).status_code == 409

    db_session.execute(
        text("UPDATE workload_daily_logs SET updated_at = :stamp WHERE id = :id"),
        {"stamp": "2026-11-21 16:30:00", "id": actual["id"]},
    )
    db_session.commit()
    legacy = client.get(daily_url, headers=auth_headers, params={"date_from": "2026-11-21"})
    headers["If-Match"] = legacy.json()["items"][0]["actual"]["version"]
    assert client.patch(url, headers=headers, json={"comment": "Правка"}).status_code == 200
    assert client.patch(url, headers=headers, json={"comment": "Повтор"}).status_code == 409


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
        "id": school.id, "name": school.name, "external_code": None, "teacher_id": teacher.id, "archived": False,
        "started_on": None, "restore_on": None,
    }]
    assert "password_hash" not in me


def test_expected_surveys_at_month_and_week_boundaries():
    from app.api.routers.workload_analytic import expected_surveys

    assert expected_surveys(date(2026, 12, 1), date(2026, 12, 14)) == {
        "daily": 10, "weekly": 2, "monthly": 0
    }
    assert expected_surveys(date(2026, 12, 25), date(2026, 12, 25)) == {
        "daily": 1, "weekly": 1, "monthly": 1
    }
    assert expected_surveys(date(2026, 12, 26), date(2026, 12, 31)) == {
        "daily": 4, "weekly": 0, "monthly": 0
    }
    assert expected_surveys(date(2026, 1, 31), date(2026, 2, 1)) == {
        "daily": 0, "weekly": 0, "monthly": 0
    }
    assert expected_surveys(date(2026, 12, 31), date(2027, 1, 4)) == {
        "daily": 3, "weekly": 1, "monthly": 0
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


def test_report_merges_question_titles_across_versions(monkeypatch):
    from io import BytesIO
    from openpyxl import load_workbook
    from app.services import survey_report

    monkeypatch.setattr(survey_report, "work_days", lambda *_: ({}, {}, {}))
    db = SimpleNamespace(get=lambda *_: SimpleNamespace(name="Школа"))
    forms = []
    for cadence in survey_report.CADENCES:
        for index, version in enumerate(("1.0", "2.0"), 1):
            day = date(2026, 11, index)
            questions = []
            answers = []
            for code, title, value in [
                (f"stress_{index}", "Стресс", index),
                ("fatigue_score", "Усталость" if index == 1 else "Усталость за день", 4),
                ("optional", "Поддержка", None),
            ]:
                kind = SurveyQuestionType.INTEGER_SCALE
                questions.append(dict(id=code, title=title, type=kind))
                if value is not None:
                    q = SimpleNamespace(code=code, title=title, type=kind, position=len(questions))
                    answers.append(SimpleNamespace(question=q, value_jsonb=value))
            template = SimpleNamespace(
                id=cadence + version, code=cadence, version=version,
                definition_jsonb={"questions": questions},
            )
            forms.append(SimpleNamespace(
                id=template.id, teacher_id="teacher", template=template, cadence=cadence,
                assessment_date=day, period_start=day, period_end=day, answers=answers,
                consent_given=True, consented_at=None,
            ))
    report = survey_report.build_report(db, "school", None, None, forms)
    book = load_workbook(BytesIO(report.getvalue()))
    for name in survey_report.CADENCES.values():
        ws = book[name]
        headers = [cell.value for cell in ws[5]]
        assert headers.count("Стресс") == 1
        assert headers[-5:] == [
            "Стресс", "Усталость", "Поддержка", "Усталость за день", "Средний балл"
        ]
        assert [cell.value for cell in ws[6][-5:]] == [1, 4, None, None, 2.5]
        assert [cell.value for cell in ws[7][-5:]] == [2, None, None, 4, 3]
        version = headers.index("Версия опроса")
        assert (ws[6][version].value, ws[7][version].value) == ("1.0", "2.0")
        if name == "Ежедневные":
            assert (ws["C6"].value, ws["C7"].value) == ("Выходной", "Рабочий день")


def test_summary_assessment():
    from app.services.survey_report import assessment

    assert assessment(None, 0) == "Мало данных для оценки"
    assert assessment(5, 2) == "Мало данных для оценки"
    assert assessment(2, 3) == "Низкая нагрузка"
    assert assessment(2.99, 3) == "Низкая нагрузка"
    assert assessment(3, 3) == "Умеренная нагрузка"
    assert assessment(3.99, 3) == "Умеренная нагрузка"
    assert assessment(4, 3) == "Высокая нагрузка"


def test_summary_keeps_teacher_hours_and_scores_separate():
    from openpyxl import Workbook
    from app.services.survey_report import CADENCES, ReportForm, summary

    book = Workbook()
    groups = {c: [] for c in CADENCES}
    labels = {c: {"Стресс за сегодня": True, "Поддержка": True} for c in CADENCES}
    directions = {c: {"Стресс за сегодня": 1, "Поддержка": -1} for c in CADENCES}
    days = {}
    for key, score, count in [("A", 5, 3), ("B", 1, 2)]:
        for i in range(count):
            day = date(2026, 11, 16 + i)
            days[day, key] = {"school": score}
            for forms in groups.values():
                forms.append(ReportForm(
                    day, key, "Да", "1", day, day, {}, {"Стресс за сегодня": score, "Поддержка": 6 - score},
                    dict(fatigue_score=score, stress_score=score, emotional_exhaustion_today=score),
                ))
    summary(book, "Школа", "Ноябрь", days, groups, labels, directions,
            {pair: "Учебный день" for pair in days})
    ws = book["Сводка"]
    assert ws["C6"].value == 17
    assert (ws["B11"].value, ws["E11"].value, ws["O11"].value) == ("A", 15, "Высокая нагрузка")
    assert (ws["B12"].value, ws["E12"].value, ws["O12"].value) == ("B", 2, "Мало данных для оценки")
    assert [cell.value for cell in ws[10][7:10]] == ["Отклонение, ч", "Отклонение, %", "Оценка нагрузки"]
    assert ws["H11"].value == Decimal("-6.6")
    assert ws["I11"].value == Decimal("-6.6") / Decimal("21.6")
    assert ws["J11"].value == "Ниже ориентира"
    assert ws["P11"].value == "Высокая нагрузка по анкетам без превышения часов"
    assert ws["P12"].value == "Мало данных для оценки"
    headers = [cell.row for cell in ws["D"] if cell.value == "Стресс за сегодня"]
    assert len(headers) == 3
    for header in headers:
        assert ws.cell(header, 5).value == "Поддержка"
        assert [c.value for c in ws[header+1][1:7]] == ["A", 3, 5, 1, 5, "Высокая нагрузка"]
        assert [c.value for c in ws[header+2][1:7]] == ["B", 2, 1, 5, None, "Мало данных для оценки"]
        assert ws.cell(header+1, 7).fill.fgColor.rgb == ws["O11"].fill.fgColor.rgb
        assert ws.cell(header+2, 7).fill.fgColor.rgb != ws.cell(header+1, 7).fill.fgColor.rgb


def test_work_type_sheet_separates_teachers_and_counts_other_hours():
    from collections import Counter
    from openpyxl import Workbook
    from app.services.survey_report import work_type_sheet

    book = Workbook()
    day = date(2026, 11, 16)
    work_type_sheet(book, {
        "B": {"Проверка": Counter(home=2)},
        "A": {"Уроки": Counter(school=6, home=1, other=0.5)},
    }, {(day, "A"): "Учебный день", (day, "B"): "Учебный день",
        (date(2026, 11, 17), "B"): "Отпуск"}, day, date(2026, 11, 18))
    ws = book["Виды работ"]
    assert ws.freeze_panes == "C7"
    assert {"B5:B6", "C5:E5", "F5:H5"} <= {str(r) for r in ws.merged_cells.ranges}
    assert (ws["C5"].value, ws["F5"].value) == ("Уроки", "Проверка")
    assert [c.value for c in ws[6][2:8]] == ["В школе", "Дома", "Итого"] * 2
    assert [c.value for c in ws[7][1:8]] == ["A", 6, 1, 7.5, 0, 0, 0]
    assert [c.value for c in ws[8][1:8]] == ["B", 0, 0, 0, 0, 2, 2]
    assert [c.value for c in ws[9][1:8]] == ["Итого по выборке", 6, 1, 7.5, 0, 2, 2]

    assert [c.value for c in ws[7][8:11]] == [7.5, Decimal("7.2"), Decimal("0.3")]
    assert ws["N7"].value == "Выше ориентира"
    assert ws["N8"].value == "Ниже ориентира"
    assert ws["I9"].value == 9.5
    assert ws["J9"].value == Decimal("14.4")
    assert [ws[f"M{row}"].value for row in (7, 8, 9)] == [2, 1, 3]


def test_time_comparison():
    from app.services.survey_report import time_comparison

    assert time_comparison(36, 36)[-1] == "На уровне ориентира"
    assert time_comparison(45, 36)[2:4] == [9, 0.25]
    assert time_comparison(2, 0)[2:] == [2, None, "Выше ориентира"]
    assert time_comparison(0, 0)[-1] == "Нет рабочих дней"


def test_weekly_result():
    from app.services.survey_report import weekly_result

    assert weekly_result("Выше ориентира", "Высокая нагрузка")[0] == "Высокая нагрузка по часам и анкетам"
    assert weekly_result("Выше ориентира", "Низкая нагрузка")[1] == "Умеренная нагрузка"
    assert weekly_result("Нет журнала", "Высокая нагрузка")[0] == "Мало данных для оценки"


def test_answer_table_versions_and_missing_consent():
    from types import SimpleNamespace as Item
    from app.services.survey_report import answer_table

    def form(version, title, given):
        q = Item(type="integer_scale", title=title, settings_jsonb={})
        template = Item(version=version, definition_jsonb={"questions": [
            {"title": title, "type": "integer_scale"},
            {"title": "Необязательный вопрос", "type": "single_choice"},
            {"title": "Личный текст", "type": "long_text"},
        ]})
        return Item(teacher_id="teacher", cadence="daily", template_id=version, template=template,
                    assessment_date=date(2026, 12, 1), status="approved", approved_at=None,
                    consented_at=None, consent_given=given, answers=[Item(question=q, value_jsonb=4)])

    columns, rows = answer_table([form("1", "Стресс", True), form("2", "Усталость", False)])
    assert columns.count("Необязательный вопрос") == 1 and "Личный текст" not in columns
    assert [r["Стресс"] for r in rows] == [4, None]
    assert [r["Усталость"] for r in rows] == [None, 4]
    assert [r["Согласие дано"] for r in rows] == ["Да", "Нет"]
    assert columns.count("Код педагога") == 1 and "№ педагога" not in columns
    assert rows[0]["Код педагога"] == rows[1]["Код педагога"]
    assert all(r["Время отправки"] is None for r in rows)

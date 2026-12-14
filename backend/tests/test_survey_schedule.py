from datetime import date

import pytest

from app.models import RoleModel, SchoolModel, TeacherModel, UserRoleModel, UserSchoolAccessModel
from app.services.survey_service import seed_surveys, survey_open


@pytest.mark.parametrize("day,weekly,monthly", [
    ("2026-12-13", False, False),
    ("2026-12-18", True, False),
    ("2026-12-25", True, True),
    ("2026-12-26", False, False),
    ("2027-01-01", True, False),
    ("2024-02-23", True, True),
    ("2026-07-24", True, False),
    ("2026-07-31", True, True),
])
def test_survey_schedule(day, weekly, monthly):
    today = date.fromisoformat(day)
    assert survey_open("daily", today)
    assert survey_open("weekly", today) == weekly
    assert survey_open("monthly", today) == monthly


def test_teacher_friday_window(client, db_session, test_user, auth_headers, monkeypatch):
    role = RoleModel(code="teacher", name="Педагог")
    school = SchoolModel(name="Школа")
    db_session.add_all([role, school])
    db_session.flush()
    db_session.add_all([
        UserRoleModel(user_id=test_user.id, role_id=role.id),
        UserSchoolAccessModel(user_id=test_user.id, school_id=school.id),
        TeacherModel(user_id=test_user.id, school_id=school.id, subject="Физика", external_id="1"),
    ])
    db_session.commit()
    seed_surveys(db_session)
    root = f"/api/v1/schools/{school.id}"
    monkeypatch.setattr("app.api.routers.surveys.current_local_date", lambda: today)
    monkeypatch.setattr("app.api.routers.surveys.enqueue_text_analysis", lambda _: None)

    def available():
        return {s["cadence"] for s in client.get(f"{root}/surveys", headers=auth_headers).json()}

    def post(path, body):
        return client.post(f"{root}/survey-responses{path}", headers=auth_headers, json=body)

    today = date(2026, 12, 18)
    assert available() == {"daily", "weekly"}
    payload = {"survey_code": "monthly_wellbeing", "consent_given": True, "answers": {"x": 1}}
    assert post("", payload).status_code == 403
    today = date(2026, 12, 25)
    assert available() == {"daily", "weekly", "monthly"}
    for code in ("weekly_reflection", "monthly_wellbeing"):
        template = client.get(f"{root}/surveys/{code}", headers=auth_headers).json()
        answers = {}
        for q in template["questions"]:
            answers[q["id"]] = (q["options"][0]["value"] if q["type"] == "single_choice"
                                else 3 if q["type"] == "integer_scale" else "Тестовый ответ")
        payload.update(survey_code=code, answers=answers)
        response = post("", payload)
        assert response.status_code == 201, response.text
        rid = response.json()["id"]
        correction = {"description": "Правка", "answers": answers}
        today = date(2026, 12, 26)
        assert available() == {"daily"}
        assert post("", payload).status_code == 403
        assert post(f"/{rid}/corrections", correction).status_code == 403
        assert post(f"/{rid}/approve", {"status": "approved"}).status_code == 403
        assert client.get(f"{root}/survey-responses/{rid}", headers=auth_headers).status_code == 200
        today = date(2027, 1, 29)
        assert post(f"/{rid}/approve", {"status": "approved"}).status_code == 409
        today = date(2026, 12, 25)
        assert post(f"/{rid}/approve", {"status": "approved"}).status_code == 200
        revoked = post(f"/{rid}/revoke-consent", {}).json()
        assert revoked["status"] == "withdrawn" and not revoked["consent_given"]
        assert revoked["consented_at"] == response.json()["consented_at"]
        assert revoked["answers"] == {} and revoked["text_analyses"] == []
        assert post(f"/{rid}/approve", {"status": "approved"}).status_code == 409
        assert post(f"/{rid}/corrections", correction).status_code == 409
        assert post("", {**payload, "consent_given": False}).status_code == 422
        replacement = post("", payload)
        assert replacement.status_code == 201 and replacement.json()["id"] != rid
        today = date(2026, 12, 26)
        assert post(f"/{replacement.json()['id']}/revoke-consent", {}).status_code == 200
        assert post("", payload).status_code == 403
        today = date(2026, 12, 25)

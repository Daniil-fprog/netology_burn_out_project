from datetime import date, datetime

from app.core.enum import RoleCode, SurveyResponseStatus, SurveySource
from app.models import (
    AuditEventModel, DailyWorkLogModel, RoleModel, SchoolModel, SurveyResponseModel,
    SurveyTemplateModel, TeacherModel, UserRoleModel, UserSchoolAccessModel,
)
from app.services.survey_service import seed_surveys


def test_transfer_history_and_return(client, db_session, test_user, other_user, auth_headers):
    db = db_session
    a, b = SchoolModel(name="А"), SchoolModel(name="Б")
    admin = RoleModel(code=RoleCode.SYSTEM_ADMIN, name="Администратор")
    teacher = RoleModel(code=RoleCode.TEACHER, name="Педагог")
    db.add_all([a, b, admin, teacher])
    db.flush()
    old = TeacherModel(user_id=other_user.id, school_id=a.id, external_id="1",
                       subject="Физика", created_at=datetime(2024, 1, 1))
    db.add_all([old, UserRoleModel(user_id=test_user.id, role_id=admin.id),
                UserRoleModel(user_id=other_user.id, role_id=teacher.id),
                UserSchoolAccessModel(user_id=other_user.id, school_id=a.id)])
    db.commit()
    seed_surveys(db)
    template = db.query(SurveyTemplateModel).filter_by(code="daily_checkin").one()
    day = date(2024, 1, 5)
    log = DailyWorkLogModel(teacher_id=old.id, work_date=day, day_type="Учебный день")
    db.add_all([log, SurveyResponseModel(
        teacher_id=old.id, school_id=a.id, template_id=template.id, cadence=template.cadence,
        assessment_date=day, period_start=day, period_end=day, comment_reference_date=day,
        status=SurveyResponseStatus.APPROVED, source=SurveySource.WEB_FORM, consent_given=True,
    )])
    db.commit()
    token = client.post("/api/v1/users/login", json={
        "login": other_user.login, "password": "otherpass123",
    }).json()["access_token"]
    own = {"Authorization": f"Bearer {token}"}
    first = f"/api/v1/schools/{a.id}"
    second = f"/api/v1/schools/{b.id}"
    url = f"{first}/teachers/{old.id}/transfer"
    data = {"school_id": b.id, "subject": "Химия", "external_id": "2", "transfer_date": "2024-01-08"}
    assert client.post(url, headers=own, json=data).status_code == 403
    for changes, status in [({"school_id": a.id}, 422), ({"transfer_date": "2099-01-01"}, 422),
                            ({"transfer_date": "2024-01-02"}, 409)]:
        assert client.post(url, headers=auth_headers, json={**data, **changes}).status_code == status
    assert old.is_active
    assert not db.query(UserSchoolAccessModel).filter_by(school_id=b.id).count()
    result = client.post(url, headers=auth_headers, json=data)
    assert result.status_code == 200, result.text
    new_id = result.json()["id"]
    assert client.post(url, headers=auth_headers, json=data).status_code == 409
    schools = client.get("/api/v1/users/me", headers=own).json()["schools"]
    assert [(s["teacher_id"], s["archived"]) for s in schools] == [(old.id, True), (new_id, False)]
    params = {"date_from": "2024-01-01", "date_to": "2024-01-31"}
    for headers in [own, auth_headers]:
        for route in ["workload/daily", "survey-responses"]:
            assert client.get(f"{first}/{route}", headers=headers, params=params).json()["total"] == 1
            assert client.get(f"{second}/{route}", headers=headers, params=params).json()["total"] == 0
        report = client.get(f"{first}/teachers/{old.id}/workload-and-wellbeing", headers=headers, params=params)
        assert len(report.json()) == 1
        assert client.get(f"{second}/teachers/{old.id}/workload-and-wellbeing",
                          headers=headers, params=params).status_code == 404
    body = {"teacher_id": new_id, "work_date": "2024-01-06", "day_type": "Учебный день"}
    assert client.post(f"{first}/workload/daily", headers=own, json={**body, "teacher_id": old.id}).status_code == 403
    assert client.post(f"{second}/workload/daily", headers=own, json=body).status_code == 403
    body["work_date"] = "2024-01-09"
    assert client.post(f"{second}/workload/daily", headers=own, json=body).status_code == 201
    back = client.post(f"{second}/teachers/{new_id}/transfer", headers=auth_headers,
                       json={**data, "school_id": a.id, "external_id": "1", "transfer_date": "2024-01-15"})
    assert back.json()["id"] == old.id
    assert db.query(TeacherModel).filter_by(user_id=other_user.id, is_active=True).count() == 1
    assert db.query(AuditEventModel).filter_by(purpose="transfer").count() == 2
    assert client.patch(f"{first}/workload/daily/{log.id}", headers=own, json={"comment": "x"}).status_code == 403
    params["date_to"] = "2024-01-19"
    stats = client.get(f"{first}/survey-analytics/completion", headers=own, params=params).json()["items"][0]
    assert stats["expected"] == {"daily": 10, "weekly": 2, "monthly": 1}
    assert stats["completed"] == 1

    # A head's scope follows their own membership, not the transferred account.
    head = RoleModel(code=RoleCode.HEAD, name="Глава")
    db.add(head)
    db.flush()
    db.query(UserRoleModel).filter_by(user_id=test_user.id).delete()
    link = UserSchoolAccessModel(user_id=test_user.id, school_id=a.id)
    db.add_all([link, UserRoleModel(user_id=test_user.id, role_id=head.id)])
    db.commit()
    for current, other in [(first, second), (second, first)]:
        assert client.get(f"{current}/workload/daily", headers=auth_headers, params=params).json()["total"] == 1
        assert client.get(f"{other}/workload/daily", headers=auth_headers, params=params).status_code == 403
        assert client.get(f"{other}/survey-responses", headers=auth_headers, params=params).status_code == 403
        link.school_id = b.id
        db.commit()

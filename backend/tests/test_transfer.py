import json
from datetime import date, datetime

from app.core.enum import RoleCode, SurveyResponseStatus, SurveySource
from app.models import (
    AuditEventModel, DailyWorkLogModel, RoleModel, SchoolModel, SurveyResponseModel,
    SurveyTemplateModel, TeacherModel, UserRoleModel, UserSchoolAccessModel,
)
from app.services.survey_service import seed_surveys


def test_transfer_history_and_return(client, db_session, test_user, other_user, auth_headers):
    db, a, b, old, log, own, first = setup_profiles(db_session, test_user, other_user, client)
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
    assert stats["expected"] == {"daily": 10, "weekly": 2, "monthly": 0}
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


def setup_profiles(db_session, test_user, other_user, client):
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
    return db, a, b, old, log, own, first


def test_withdraw_and_revoke(client, db_session, test_user, other_user, auth_headers):
    db, _, _, teacher, _, own, first = setup_profiles(db_session, test_user, other_user, client)
    response = db.query(SurveyResponseModel).filter_by(teacher_id=teacher.id).one()
    url = f"{first}/survey-responses/{response.id}"
    export = f"{first}/surveys/exports?format=json"
    assert client.post(url + "/withdraw", headers=auth_headers).status_code == 404
    assert len(client.get(export, headers=auth_headers).json()) == 1
    item = client.post(url + "/withdraw", headers=own).json()
    assert item["status"] == "withdrawn" and item["withdrawn_at"] and item["consent_given"]
    assert client.get(export, headers=auth_headers).json() == []
    assert len(client.get(export + "&status=withdrawn", headers=auth_headers).json()) == 1
    for _ in range(2):
        result = client.post(url + "/revoke-consent", headers=own).json()
        assert result["consent_revoked_at"] and not result["consent_given"]
        assert result["withdrawn_at"] == item["withdrawn_at"]
    assert db.query(AuditEventModel).filter_by(purpose="revoke_consent").count() == 1
    assert client.get(export + "&status=withdrawn", headers=auth_headers).json() == []


def test_archive_restore(client, db_session, test_user, other_user, auth_headers):
    db, a, _, teacher, log, own, first = setup_profiles(db_session, test_user, other_user, client)
    url = f"{first}/teachers/{teacher.id}"
    data = {"ended_on": "2024-01-05", "archive_reason": "Увольнение", "revoke_access": True}
    assert client.post(url + "/archive", headers=own, json=data).status_code == 403
    assert client.post(url + "/archive", headers=auth_headers,
                       json={**data, "ended_on": "2024-01-04"}).status_code == 409
    assert client.post(url + "/archive", headers=auth_headers, json=data).status_code == 200
    assert not teacher.is_active and teacher.archive_reason == "Увольнение"
    assert client.post(url + "/restore", headers=auth_headers, json={"started_on": "2024-01-05"}).status_code == 422
    assert client.post(url + "/restore", headers=auth_headers, json={"started_on": "2024-01-07"}).status_code == 200
    assert teacher.is_active and teacher.archive_reason is None
    assert teacher.previous_periods[0]["end"] == "2024-01-05"
    assert teacher.previous_periods[0]["archive_reason"] == "Увольнение"
    assert log.teacher_id == teacher.id and db.query(SurveyResponseModel).count() == 1
    assert not db.query(UserSchoolAccessModel).filter_by(user_id=other_user.id, school_id=a.id).count()
    assert db.query(UserRoleModel).filter_by(user_id=other_user.id).count() == 1


def test_scheduled_restore(client, db_session, test_user, other_user, auth_headers, monkeypatch):
    from app.services.teacher_transfer import activate_due_profiles

    db, _, b, teacher, log, own, first = setup_profiles(db_session, test_user, other_user, client)
    monkeypatch.setattr("app.services.teacher_transfer.current_local_date", lambda: date(2026, 12, 14))
    url = f"{first}/teachers/{teacher.id}"
    archive = {"ended_on": "2026-12-14", "archive_reason": "Увольнение"}
    assert client.post(url + "/archive", headers=auth_headers, json=archive).status_code == 200
    plan = {"started_on": "2026-12-15"}
    assert client.post(url + "/restore", headers=own, json=plan).status_code == 403
    scheduled = client.post(url + "/restore", headers=auth_headers, json=plan).json()
    assert scheduled["restore_on"] == "2026-12-15" and not scheduled["is_active"]
    assert client.get("/api/v1/users/me", headers=own).json()["schools"][0]["restore_on"] == "2026-12-15"
    assert client.get(first + "/teachers", headers=auth_headers).json()["items"][0]["restore_on"] == "2026-12-15"
    assert client.post(url + "/cancel-restore", headers=own).status_code == 403
    assert client.post(url + "/cancel-restore", headers=auth_headers).status_code == 200
    activate_due_profiles(db, date(2026, 12, 15))
    assert not teacher.is_active and teacher.restore_on is None
    assert client.post(url + "/restore", headers=auth_headers, json=plan).status_code == 200
    later = {"started_on": "2026-12-20"}
    assert client.post(url + "/restore", headers=auth_headers, json=later).status_code == 200
    other = TeacherModel(user_id=other_user.id, school_id=b.id, subject="Физика", external_id="2",
                         started_on=date(2023, 1, 1), ended_on=date(2023, 12, 31), is_active=False)
    db.add(other)
    db.commit()
    conflict = f"/api/v1/schools/{b.id}/teachers/{other.id}/restore"
    assert client.post(conflict, headers=auth_headers, json=later).status_code == 409
    activate_due_profiles(db, date(2026, 12, 19))
    assert not teacher.is_active and not teacher.previous_periods
    activate_due_profiles(db, date(2026, 12, 20))
    activate_due_profiles(db, date(2026, 12, 21))
    assert teacher.is_active and teacher.started_on == date(2026, 12, 20)
    assert teacher.ended_on is None and teacher.restore_on is None
    assert len(teacher.previous_periods) == 1 and teacher.previous_periods[0]["end"] == "2026-12-14"
    assert log.teacher_id == teacher.id
    assert db.query(AuditEventModel).filter_by(purpose="restore").count() == 1
    assert client.post(url + "/cancel-restore", headers=auth_headers).status_code == 409


def test_workload_date_limit(client, db_session, test_user, other_user, monkeypatch):
    db, _, _, teacher, log, own, first = setup_profiles(db_session, test_user, other_user, client)
    today = date(2024, 1, 4)
    monkeypatch.setattr("app.api.routers.workload.current_local_date", lambda: today)
    url = f"{first}/workload/daily"
    body = {"teacher_id": teacher.id, "day_type": "Учебный день", "work_date": "2024-01-06"}
    for status in ("draft", "completed", "not_started"):
        result = client.post(url, headers=own, json={**body, "status": status})
        assert result.status_code == 422 and "будущую дату" in result.json()["detail"]
    assert client.patch(f"{url}/{log.id}", headers=own, json={"comment": "x"}).status_code == 422
    assert db.query(DailyWorkLogModel).count() == 1 and log.comment is None
    today = date(2024, 1, 6)
    assert client.post(url, headers=own, json=body).status_code == 201
    assert client.patch(f"{url}/{log.id}", headers=own, json={"comment": "x"}).status_code == 200
    for changes in ({"work_date": "2024-01-07"}, {"status": None}, {"day_type": None}):
        assert client.patch(f"{url}/{log.id}", headers=own, json=changes).status_code == 422


def test_work_type_and_journal_contract(client, db_session, test_user, other_user, auth_headers):
    db, _, _, teacher, log, own, first = setup_profiles(db_session, test_user, other_user, client)
    directory = "/api/v1/work-types"
    data = {"name": "Другое", "code": "test", "category_group": "Прочее", "requires_comment": True}
    wid = client.post(directory, headers=auth_headers, json=data).json()["id"]
    work_type = f"{directory}/{wid}"
    daily = f"{first}/workload/daily"
    entry = {"duration_hours": 1, "location": "school", "work_type_id": wid}
    body = {"teacher_id": teacher.id, "day_type": "Учебный день", "work_date": "2024-01-06"}
    for comment in (None, "", "  "):
        entries = [{**entry, "comment": comment}]
        assert client.post(daily, headers=own, json={**body, "entries": entries}).status_code == 422
        assert client.patch(f"{daily}/{log.id}", headers=own, json={"entries": entries}).status_code == 422
    created = client.post(daily, headers=own, json={
        **body, "status": "completed", "entries": [{**entry, "comment": "Проверка"}],
    })
    assert created.status_code == 201
    url = f"{daily}/{created.json()['actual']['id']}"
    assert client.patch(url, headers=own, json={"entries": []}).status_code == 422
    assert client.patch(url, headers=own, json={"comment": "Урок"}).status_code == 200
    for key in ("name", "category_group", "complexity_weight", "requires_comment", "is_active"):
        assert client.patch(work_type, headers=auth_headers, json={key: None}).status_code == 422
    archived = client.patch(work_type, headers=auth_headers, json={"is_active": False}).json()
    assert archived["archived_at"] and not archived["is_active"]
    restored = client.patch(work_type, headers=auth_headers, json={"is_active": True}).json()
    assert restored["archived_at"] is None and restored["is_active"]
    assert client.get(first + "/survey-responses?status=unknown", headers=own).status_code == 422


def test_school_code_conflict(client, db_session, test_user, other_user, auth_headers):
    setup_profiles(db_session, test_user, other_user, client)
    url = "/api/v1/schools"
    data = {"name": " Школа ", "external_code": " abc "}
    result = client.post(url, headers=auth_headers, json=data)
    assert result.status_code == 201
    assert result.json()["name"] == "Школа" and result.json()["external_code"] == "abc"
    assert client.post(url, headers=auth_headers, json=data).status_code == 409
    assert client.post(url, headers=auth_headers, json={"name": "  "}).status_code == 422
    assert client.post(url, headers=auth_headers, json={"name": "В"}).status_code == 201


def test_empty_school_day(client, db_session, test_user, other_user):
    _, _, _, teacher, _, own, first = setup_profiles(db_session, test_user, other_user, client)
    url = f"{first}/workload/daily"
    data = {"teacher_id": teacher.id, "work_date": "2024-01-08", "day_type": "Учебный день"}
    result = client.post(url, headers=own, json={**data, "status": "completed", "entries": []})
    assert result.status_code == 422
    draft = client.post(url, headers=own, json={**data, "status": "draft"})
    assert draft.status_code == 201
    patch = f"{url}/{draft.json()['actual']['id']}"
    assert client.patch(patch, headers=own, json={"status": "completed"}).status_code == 422
    weekend = {"status": "completed", "day_type": "Выходной"}
    assert client.patch(patch, headers=own, json=weekend).status_code == 200
    assert client.patch(patch, headers=own, json={"day_type": "Учебный день"}).status_code == 422


def test_catalog_import_validates_before_writing(client, db_session, test_user, other_user, auth_headers):
    db, _, _, _, _, _, first = setup_profiles(db_session, test_user, other_user, client)
    url = f"{first}/surveys"

    def upload(payload, dry_run):
        return client.post(
            url + "/templates/import", headers=auth_headers, params={"dry_run": dry_run},
            files={"file": ("file.json", json.dumps(payload), "application/json")},
        )

    question = {"id": "q", "type": "integer_scale", "title": "Вопрос"}
    survey = {"code": "extra", "title": "Анкета", "version": "1", "cadence": "daily",
              "estimated_minutes": 1, "questions": [question]}
    for dry_run in (True, False):
        for payload in (None, [], {}, {"surveys": []}, {"surveys": [survey, survey]}):
            assert upload(payload, dry_run).status_code == 422
        for changes in (
            {"cadence": "other"}, {"title": " "}, {"estimated_minutes": True},
            {"questions": []}, {"questions": [question, question]},
            {"questions": [{**question, "step": 0}]},
            {"questions": [{**question, "type": "single_choice"}]},
        ):
            invalid = {**survey, "code": "invalid", **changes}
            assert upload({"surveys": [survey, invalid]}, dry_run).status_code == 422
    catalog = {"surveys": [survey]}
    assert upload(catalog, True).json() == {"valid": True, "templates": 1, "questions": 1}
    assert db.query(SurveyTemplateModel).count() == 3
    assert upload(catalog, False).json() == {"created": 1, "templates": 1}
    for dry_run in (True, False):
        assert upload({"surveys": [{**survey, "title": "Изменена"}]}, dry_run).status_code == 409
    assert len(client.get(url, headers=auth_headers).json()) == 4
    db.query(SurveyTemplateModel).filter_by(code="extra").update({"cadence": "other"})
    db.commit()
    assert len(client.get(url, headers=auth_headers).json()) == 3

"""RBAC and audit coverage for MVP 1 administrative operations."""

import pytest
from fastapi import HTTPException

from app.core.access import require_own_teacher
from app.core.enum import (
    AuditAction,
    AuditEntityType,
    RoleCode,
    SurveyTemplateStatus,
)
from app.models import (
    AuditEventModel,
    RoleModel,
    SchoolModel,
    TeacherModel,
    SurveyTemplateModel,
    UserRoleModel,
    UserSchoolAccessModel,
)
from app.services.survey_service import seed_surveys


def assign_role(db, user_id: int, code: RoleCode) -> None:
    role = RoleModel(code=code, name=code)
    db.add(role)
    db.flush()
    db.add(UserRoleModel(user_id=user_id, role_id=role.id))
    db.commit()


def test_system_admin_has_global_school_access_and_actions_are_audited(
    client,
    db_session,
    test_user,
    other_user,
    auth_headers,
):
    assign_role(db_session, test_user.id, RoleCode.SYSTEM_ADMIN)
    db_session.add(RoleModel(code=RoleCode.TEACHER, name=RoleCode.TEACHER))
    db_session.commit()

    school_response = client.post(
        "/api/v1/schools",
        headers=auth_headers,
        json={"name": "Школа № 1", "external_code": "school-1"},
    )
    assert school_response.status_code == 201
    school_id = school_response.json()["id"]

    schools_response = client.get("/api/v1/schools", headers=auth_headers)
    assert schools_response.status_code == 200
    assert [item["id"] for item in schools_response.json()] == [school_id]

    # No user_school_access row is required for a global system administrator.
    assert db_session.query(UserSchoolAccessModel).filter_by(
        user_id=test_user.id,
        school_id=school_id,
    ).first() is None

    teacher_response = client.post(
        f"/api/v1/schools/{school_id}/teachers",
        headers=auth_headers,
        json={
            "user_id": other_user.id,
            "external_id": "teacher-1",
            "full_name": "Иванова Анна",
            "subject": "Математика",
        },
    )
    assert teacher_response.status_code == 201

    duplicate_teacher_response = client.post(
        f"/api/v1/schools/{school_id}/teachers",
        headers=auth_headers,
        json={
            "user_id": other_user.id,
            "external_id": "teacher-duplicate",
            "full_name": "Иванова Анна",
            "subject": "Математика",
        },
    )
    assert duplicate_teacher_response.status_code == 409
    assert duplicate_teacher_response.json() == {
        "detail": "У пользователя уже есть профиль преподавателя"
    }

    access_response = client.post(
        f"/api/v1/schools/{school_id}/members",
        headers=auth_headers,
        json={"user_id": other_user.id},
    )
    assert access_response.status_code == 201

    events = db_session.query(AuditEventModel).order_by(AuditEventModel.changed_at).all()
    assert [(event.action, event.entity_type) for event in events] == [
        (AuditAction.CREATE, AuditEntityType.SCHOOL),
        (AuditAction.CREATE, AuditEntityType.TEACHER),
        (AuditAction.GRANT, AuditEntityType.USER_SCHOOL_ACCESS),
    ]
    assert all(event.actor_id == test_user.id for event in events)
    assert all(event.school_id == school_id for event in events)
    roles = f"/api/v1/users/{other_user.id}/roles"
    assert client.get(roles, headers=auth_headers).json() == []
    assert client.post(roles, headers=auth_headers, json={"role": "teacher"}).json() == ["teacher"]
    member = f"/api/v1/schools/{school_id}/members/{other_user.id}"
    assert client.delete(member, headers=auth_headers).status_code == 204
    assert client.get(roles, headers=auth_headers).json() == ["teacher"]
    assert db_session.get(TeacherModel, teacher_response.json()["id"]) is not None


def test_regular_user_cannot_create_school(client, auth_headers):
    response = client.post(
        "/api/v1/schools",
        headers=auth_headers,
        json={"name": "Запрещённая школа"},
    )

    assert response.status_code == 403


def test_teacher_gets_clear_role_error_when_export_is_forbidden(
    client,
    db_session,
    test_user,
    auth_headers,
):
    assign_role(db_session, test_user.id, RoleCode.TEACHER)
    school = SchoolModel(name="Школа без прав на экспорт")
    db_session.add(school)
    db_session.flush()
    db_session.add(
        UserSchoolAccessModel(
            user_id=test_user.id,
            school_id=school.id,
        )
    )
    db_session.commit()

    response = client.get(
        f"/api/v1/schools/{school.id}/surveys/exports?format=json",
        headers=auth_headers,
    )

    assert response.status_code == 403
    assert response.json() == {"detail": "Недостаточно прав"}


def test_system_admin_can_read_all_survey_versions_and_statuses(
    client,
    db_session,
    test_user,
    auth_headers,
):
    assign_role(db_session, test_user.id, RoleCode.SYSTEM_ADMIN)
    school = SchoolModel(name="Школа администратора")
    db_session.add(school)
    db_session.commit()
    seed_surveys(db_session)

    current = db_session.query(SurveyTemplateModel).filter_by(
        code="daily_checkin"
    ).one()
    current.status = SurveyTemplateStatus.DRAFT
    previous_definition = {
        **current.definition_jsonb,
        "version": "0.9.0",
    }
    db_session.add(
        SurveyTemplateModel(
            code=current.code,
            version="0.9.0",
            title=current.title,
            cadence=current.cadence,
            locale=current.locale,
            estimated_minutes=current.estimated_minutes,
            definition_jsonb=previous_definition,
            content_hash="previous-version-hash",
            status=SurveyTemplateStatus.PUBLISHED,
            is_current=None,
        )
    )
    db_session.commit()

    response = client.get(
        f"/api/v1/schools/{school.id}/surveys",
        headers=auth_headers,
    )
    assert response.status_code == 200
    templates = response.json()
    assert len(templates) == 4
    assert {
        (template["code"], template["version"], template["status"])
        for template in templates
    } >= {
        ("daily_checkin", "0.9.0", SurveyTemplateStatus.PUBLISHED),
        ("daily_checkin", "1.0.0", SurveyTemplateStatus.DRAFT),
    }

    current_response = client.get(
        f"/api/v1/schools/{school.id}/surveys/daily_checkin",
        headers=auth_headers,
    )
    assert current_response.status_code == 404

    version_response = client.get(
        f"/api/v1/schools/{school.id}/surveys/daily_checkin/versions/0.9.0",
        headers=auth_headers,
    )
    assert version_response.status_code == 200
    assert version_response.json()["version"] == "0.9.0"

    draft_version_response = client.get(
        f"/api/v1/schools/{school.id}/surveys/daily_checkin/versions/1.0.0",
        headers=auth_headers,
    )
    assert draft_version_response.status_code == 200
    assert draft_version_response.json()["version"] == "1.0.0"


def test_work_type_directory_is_readable_by_all_authenticated_users_but_editable_only_by_system_admin(
    client,
    db_session,
    test_user,
    auth_headers,
):
    assert client.get("/api/v1/work-types", headers=auth_headers).status_code == 200
    assert client.get(
        "/api/v1/work-types?include_archived=true",
        headers=auth_headers,
    ).status_code == 200

    payload = {
        "code": "test_work_type",
        "name": "Тестовый вид работы",
        "category_group": "test",
        "complexity_weight": "0.1000",
    }
    assert client.post("/api/v1/work-types", headers=auth_headers, json=payload).status_code == 403

    assign_role(db_session, test_user.id, RoleCode.SYSTEM_ADMIN)
    assert client.post("/api/v1/work-types", headers=auth_headers, json=payload).status_code == 201


def test_require_own_teacher_rejects_inactive_profile(db_session, test_user):
    assign_role(db_session, test_user.id, RoleCode.TEACHER)
    school = SchoolModel(name="Школа с неактивным преподавателем")
    db_session.add(school)
    db_session.flush()
    db_session.add(
        TeacherModel(
            school_id=school.id,
            user_id=test_user.id,
            external_id="inactive-teacher",
            full_name=test_user.name,
            subject="Математика",
            is_active=False,
        )
    )
    db_session.commit()

    with pytest.raises(HTTPException) as exc_info:
        require_own_teacher(db_session, test_user.id, school.id)

    assert exc_info.value.status_code == 403
    assert exc_info.value.detail == "Профиль преподавателя деактивирован"


def test_revoke_global_role_and_regrant_in_existing_school(
    client, db_session, test_user, other_user, auth_headers,
):
    path = f"/api/v1/users/{other_user.id}/roles"
    assign_role(db_session, other_user.id, RoleCode.HEAD)
    assign_role(db_session, other_user.id, RoleCode.DIRECTOR)
    assert client.get(path, headers=auth_headers).status_code == 403
    assert client.delete(f"{path}/head", headers=auth_headers).status_code == 403

    assign_role(db_session, test_user.id, RoleCode.SYSTEM_ADMIN)
    own_role = f"/api/v1/users/{test_user.id}/roles/system_admin"
    assert client.delete(own_role, headers=auth_headers).status_code == 409
    assert client.get(path, headers=auth_headers).json() == ["director", "head"]

    school = SchoolModel(name="Школа")
    db_session.add(school)
    db_session.flush()
    member = UserSchoolAccessModel(user_id=other_user.id, school_id=school.id)
    db_session.add(member)
    db_session.commit()
    member_id = member.id

    response = client.delete(f"{path}/head", headers=auth_headers)
    assert response.status_code == 200
    assert response.json() == ["director"]
    assert client.delete(f"{path}/head", headers=auth_headers).status_code == 404
    event = db_session.query(AuditEventModel).filter_by(action=AuditAction.REVOKE).one()
    assert event.actor_id == test_user.id
    assert event.changes == {"user_id": other_user.id, "role": "head"}
    assert client.delete(f"{path}/director", headers=auth_headers).json() == []
    assert db_session.get(UserSchoolAccessModel, member_id) is not None

    body = {"role": "head"}
    assert client.post(path, headers=auth_headers, json=body).status_code == 201
    assert client.get(path, headers=auth_headers).json() == ["head"]
    assert client.post(path, headers=auth_headers, json=body).status_code == 409
    assert db_session.get(UserSchoolAccessModel, member_id) is not None


def test_independent_school_access(client, db_session, test_user, other_user, auth_headers):
    schools = [SchoolModel(name=name) for name in ("А", "Б")]
    db_session.add_all([*schools, RoleModel(code="director", name="Директор")])
    db_session.commit()
    account = f"/api/v1/users/{other_user.id}"
    roles = f"{account}/roles"
    links = f"{account}/schools"
    first, second = [f"/api/v1/schools/{s.id}/members" for s in schools]
    remove = f"{first}/{other_user.id}"
    body = {"user_id": other_user.id}
    role = {"role": "director"}
    assert client.get(links, headers=auth_headers).status_code == 403
    assert client.post(roles, headers=auth_headers, json=role).status_code == 403
    assert client.post(first, headers=auth_headers, json=body).status_code == 403
    assert client.delete(remove, headers=auth_headers).status_code == 403
    assign_role(db_session, test_user.id, RoleCode.SYSTEM_ADMIN)
    assert client.post(first, headers=auth_headers, json={**body, **role}).status_code == 422
    assert client.post(roles, headers=auth_headers, json=role).status_code == 201
    assert client.get(links, headers=auth_headers).json() == []
    for url in (first, second):
        assert client.post(url, headers=auth_headers, json=body).status_code == 201
        assert client.post(url, headers=auth_headers, json=body).status_code == 409
    assert client.delete(remove, headers=auth_headers).status_code == 204
    assert client.delete(remove, headers=auth_headers).status_code == 404
    assert client.get(links, headers=auth_headers).json() == [schools[1].id]
    assert client.get(roles, headers=auth_headers).json() == ["director"]
    events = db_session.query(AuditEventModel).all()
    assert {(e.action, e.entity_type) for e in events} == {
        ("grant", "user_role"), ("grant", "user_school_access"), ("revoke", "user_school_access"),
    }

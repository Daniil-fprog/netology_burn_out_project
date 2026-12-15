import pytest

from app.core.enum import RoleCode
from app.models import (
    RoleModel,
    SchoolModel,
    TeacherModel,
    UserRoleModel,
    UserSchoolAccessModel,
)


@pytest.fixture
def school_staff(db_session, test_user):
    role = RoleModel(code=RoleCode.TEACHER, name="Преподаватель")
    school = SchoolModel(name="Лицей")
    other = SchoolModel(name="Гимназия")
    db_session.add_all([role, school, other])
    db_session.flush()
    own = TeacherModel(
        school_id=school.id, user_id=test_user.id, external_id="me",
        full_name=test_user.name, subject="Химия",
    )
    db_session.add_all([
        UserRoleModel(user_id=test_user.id, role_id=role.id),
        UserSchoolAccessModel(user_id=test_user.id, school_id=school.id),
        own,
        TeacherModel(school_id=school.id, external_id="a", full_name="Анна", subject="Физика"),
        TeacherModel(school_id=school.id, external_id="b", full_name="Борис", subject="История"),
        TeacherModel(school_id=school.id, external_id="c", full_name="Вера", subject="География", is_active=False),
        TeacherModel(school_id=other.id, external_id="d", full_name="Глеб", subject="Биология"),
    ])
    db_session.commit()
    return own, other


def test_colleagues_only_show_names_and_subjects(client, school_staff, auth_headers):
    own, other = school_staff
    url = f"/api/v1/schools/{own.school_id}"
    response = client.get(f"{url}/colleagues?page_size=1", headers=auth_headers)
    assert response.status_code == 200
    assert response.json() == {
        "page": 1, "page_size": 1, "total": 2,
        "items": [{"full_name": "Анна", "subject": "Физика"}],
    }
    second = client.get(f"{url}/colleagues?page_size=1&page=2", headers=auth_headers)
    assert second.json()["items"] == [{"full_name": "Борис", "subject": "История"}]
    profiles = client.get(f"{url}/teachers", headers=auth_headers).json()
    assert profiles["total"] == 1
    assert profiles["items"][0]["id"] == own.id
    assert client.get(f"{url}/colleagues").status_code == 401
    assert client.get(f"/api/v1/schools/{other.id}/colleagues", headers=auth_headers).status_code == 403


@pytest.mark.parametrize("state", ["archived", "unlinked", "no_access", "no_role"])
def test_colleagues_require_active_membership(client, db_session, school_staff, auth_headers, state):
    own, _ = school_staff
    if state == "archived":
        own.is_active = False
    elif state == "unlinked":
        own.user_id = None
    elif state == "no_access":
        db_session.query(UserSchoolAccessModel).filter_by(user_id=own.user_id).delete()
    else:
        db_session.query(UserRoleModel).filter_by(user_id=own.user_id).delete()
    db_session.commit()
    response = client.get(f"/api/v1/schools/{own.school_id}/colleagues", headers=auth_headers)
    assert response.status_code == 403

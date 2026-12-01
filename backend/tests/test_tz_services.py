"""Service-level acceptance checks derived from the MVP 1 specification."""

from app.models.user import UserModel
from app.models.work_type import WorkTypeModel
from app.schemas.work_type import WorkTypeCreate
from app.services.work_type_service import archive_work_type, create_work_type, list_work_types


def test_work_type_is_archived_instead_of_deleted(db_session):
    actor = UserModel(name="Администратор", login="admin-service-test", password_hash="hash")
    db_session.add(actor)
    db_session.commit()
    item = create_work_type(db_session, WorkTypeCreate(code="mentoring", name="Наставничество", category_group="support"), actor.id)

    archive_work_type(db_session, item.id, actor.id)

    assert db_session.query(WorkTypeModel).filter_by(id=item.id).first() is not None
    assert list_work_types(db_session) == []
    assert list_work_types(db_session, include_archived=True)[0].is_active is False

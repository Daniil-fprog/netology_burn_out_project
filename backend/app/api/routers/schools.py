"""School directory and membership administration endpoints."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.schemas import responses as out
from app.core.access import (
    require_roles,
    require_school_access,
    user_role_codes,
)
from app.core.enum import AuditAction, AuditEntityType, RoleCode
from app.core.security import get_current_user
from app.db.database import get_db
from app.models.access import UserSchoolAccessModel
from app.models.audit import AuditEventModel
from app.models.organization import SchoolModel
from app.models.user import UserModel
from app.schemas.access import AccessCreate
from app.schemas.organization import SchoolCreate


router = APIRouter(tags=["Schools"])


@router.post(
    "/schools", status_code=201, response_model=out.School,
    responses={409: {"description": "Школа с таким кодом уже существует"}},
)
def create_school(
    data: SchoolCreate,
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Создаёт школу от имени системного администратора и записывает событие аудита."""

    require_roles(db, user.id, {RoleCode.SYSTEM_ADMIN})

    school = SchoolModel(name=data.name, external_code=data.external_code)

    db.add(school)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        if data.external_code and db.query(SchoolModel.id).filter_by(
            external_code=data.external_code
        ).first():
            raise HTTPException(409, "Школа с таким кодом уже существует") from exc
        raise

    db.add(
        AuditEventModel(
            actor_id=user.id,
            action=AuditAction.CREATE,
            entity_type=AuditEntityType.SCHOOL,
            entity_id=school.id,
            school_id=school.id,
            changes={"name": school.name, "external_code": school.external_code},
        )
    )

    db.commit()
    db.refresh(school)

    return {"id": school.id, "name": school.name, "external_code": school.external_code}


@router.get("/schools", response_model=list[out.School])
def list_schools(
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Возвращает школы, назначенные пользователю; администратору доступны все школы."""

    query = db.query(SchoolModel)

    if RoleCode.SYSTEM_ADMIN not in user_role_codes(db, user.id):
        query = query.join(
            UserSchoolAccessModel,
            UserSchoolAccessModel.school_id == SchoolModel.id,
        ).filter(UserSchoolAccessModel.user_id == user.id)

    rows = query.order_by(SchoolModel.name).all()

    return [
        {"id": item.id, "name": item.name, "external_code": item.external_code}
        for item in rows
    ]


@router.post("/schools/{school_id}/members", status_code=201, response_model=out.Membership)
def add_school_member(
    school_id: str,
    data: AccessCreate,
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Предоставляет доступ к школе без изменения ролей."""

    require_school_access(db, user.id, school_id, {RoleCode.SYSTEM_ADMIN})

    if not db.query(UserModel).filter_by(id=data.user_id).first():
        raise HTTPException(status_code=404, detail="Пользователь не найден")

    if db.query(UserSchoolAccessModel).filter_by(
        user_id=data.user_id, school_id=school_id
    ).first():
        raise HTTPException(status_code=409, detail="Доступ к школе уже выдан")

    member = UserSchoolAccessModel(school_id=school_id, user_id=data.user_id)
    db.add(member)
    db.flush()

    db.add(
        AuditEventModel(
            actor_id=user.id,
            action=AuditAction.GRANT,
            entity_type=AuditEntityType.USER_SCHOOL_ACCESS,
            entity_id=member.id,
            school_id=school_id,
            changes={"user_id": data.user_id},
        )
    )

    db.commit()
    db.refresh(member)

    return {
        "id": member.id,
        "user_id": member.user_id,
        "school_id": member.school_id,
    }


@router.delete("/schools/{school_id}/members/{user_id}", status_code=204)
def remove_school_member(
    school_id: str,
    user_id: int,
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Отзывает явный доступ к одной школе, сохраняя роли и профиль."""

    require_school_access(db, user.id, school_id, {RoleCode.SYSTEM_ADMIN})
    member = db.query(UserSchoolAccessModel).filter_by(
        school_id=school_id, user_id=user_id
    ).first()
    if member is None:
        raise HTTPException(status_code=404, detail="Доступ к школе не найден")
    db.add(AuditEventModel(
        actor_id=user.id,
        action=AuditAction.REVOKE,
        entity_type=AuditEntityType.USER_SCHOOL_ACCESS,
        entity_id=member.id,
        school_id=school_id,
        changes={"user_id": user_id},
    ))
    db.delete(member)
    db.commit()

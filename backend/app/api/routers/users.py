from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.core.config import APP_TIMEZONE
from app.core.security import get_current_user
from app.core.access import assign_role, require_roles, user_role_codes
from app.schemas.access import RoleGrant
from app.core.enum import AuditAction, AuditEntityType, RoleCode
from app.db.database import get_db
from app.models.user import UserModel
from app.models.audit import AuditEventModel
from app.models.role import RoleModel, UserRoleModel
from app.models.access import UserSchoolAccessModel
from app.models.organization import SchoolModel
from app.models.teacher import TeacherModel
from app.schemas.user import CurrentUserOut, UserCreate, UserOut
from app.services.user_service import register_user_service


router = APIRouter(prefix="/users", tags=["Users"])


@router.post("/register", response_model=UserOut)
def register_user(
    user_data: UserCreate,
    db: Session = Depends(get_db),
):
    """Регистрирует новую учётную запись пользователя с уникальным логином."""

    return register_user_service(user_data, db)


@router.get("/me", response_model=CurrentUserOut)
def get_me(
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_user),
):
    """Возвращает профиль активного пользователя, определённого по JWT."""

    roles = user_role_codes(db, current_user.id)
    schools = db.query(SchoolModel, TeacherModel).outerjoin(
        TeacherModel,
        (TeacherModel.school_id == SchoolModel.id)
        & (TeacherModel.user_id == current_user.id)
        & (TeacherModel.is_active.is_(True) | TeacherModel.ended_on.isnot(None)),
    )
    if RoleCode.SYSTEM_ADMIN not in roles:
        schools = schools.join(
            UserSchoolAccessModel, UserSchoolAccessModel.school_id == SchoolModel.id
        ).filter(UserSchoolAccessModel.user_id == current_user.id)

    return {
        **UserOut.model_validate(current_user, from_attributes=True).model_dump(),
        "time_zone": APP_TIMEZONE,
        "roles": sorted(roles),
        "schools": [
            {
                "id": school.id,
                "name": school.name,
                "external_code": school.external_code,
                "teacher_id": teacher.id if teacher else None,
                "archived": bool(teacher and not teacher.is_active),
                "started_on": teacher.started_on if teacher else None,
                "restore_on": teacher.restore_on if teacher else None,
            }
            for school, teacher in schools.order_by(SchoolModel.name, SchoolModel.id)
        ],
    }


@router.get("/", response_model=list[UserOut])
def get_users(
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_user),
):
    """Возвращает системному администратору список всех пользователей."""

    require_roles(db, current_user.id, {RoleCode.SYSTEM_ADMIN})
    return db.query(UserModel).all()


@router.get("/{userId}", response_model=UserOut)
def get_user_by_id(
    userId: int,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_user),
):
    """Возвращает системному администратору пользователя с указанным ID."""

    require_roles(db, current_user.id, {RoleCode.SYSTEM_ADMIN})
    user = db.query(UserModel).filter(UserModel.id == userId).first()
    if user is None:
        raise HTTPException(status_code=404, detail="Пользователь не найден")

    return user


@router.get("/{userId}/roles", response_model=list[RoleCode])
def list_user_roles(
    userId: int,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_user),
):
    """Возвращает глобальные роли пользователя для администратора."""

    require_roles(db, current_user.id, {RoleCode.SYSTEM_ADMIN})
    if db.get(UserModel, userId) is None:
        raise HTTPException(status_code=404, detail="Пользователь не найден")
    return sorted(user_role_codes(db, userId))


@router.get("/{userId}/schools", response_model=list[str])
def list_user_schools(
    userId: int,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_user),
):
    """Возвращает только явно назначенные школы, без глобальных прав администратора."""

    require_roles(db, current_user.id, {RoleCode.SYSTEM_ADMIN})
    if db.get(UserModel, userId) is None:
        raise HTTPException(status_code=404, detail="Пользователь не найден")
    rows = db.query(UserSchoolAccessModel.school_id).filter_by(user_id=userId)
    return sorted(school_id for (school_id,) in rows)


@router.post("/{userId}/roles", status_code=201, response_model=list[RoleCode])
def grant_user_role(
    userId: int,
    data: RoleGrant,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_user),
):
    """Назначает глобальную роль без изменения списка школ."""

    require_roles(db, current_user.id, {RoleCode.SYSTEM_ADMIN})
    if db.get(UserModel, userId) is None:
        raise HTTPException(status_code=404, detail="Пользователь не найден")
    assignment = assign_role(db, userId, data.role)
    db.flush()
    db.add(AuditEventModel(
        actor_id=current_user.id,
        action=AuditAction.GRANT,
        entity_type=AuditEntityType.USER_ROLE,
        entity_id=assignment.id,
        changes={"user_id": userId, "role": data.role.value},
    ))
    db.commit()
    return sorted(user_role_codes(db, userId))


@router.delete("/{userId}/roles/{role}", response_model=list[RoleCode])
def revoke_user_role(
    userId: int,
    role: RoleCode,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_user),
):
    """Снимает роль во всех школах, сохраняя привязки к школам и профили."""

    require_roles(db, current_user.id, {RoleCode.SYSTEM_ADMIN})
    if userId == current_user.id and role == RoleCode.SYSTEM_ADMIN:
        raise HTTPException(status_code=409, detail="Нельзя снять с себя роль системного администратора")

    assignment = (
        db.query(UserRoleModel)
        .join(RoleModel, RoleModel.id == UserRoleModel.role_id)
        .filter(UserRoleModel.user_id == userId, RoleModel.code == role.value)
        .first()
    )
    if assignment is None:
        raise HTTPException(status_code=404, detail="Назначение роли не найдено")

    db.delete(assignment)
    db.add(AuditEventModel(
        actor_id=current_user.id,
        action=AuditAction.REVOKE,
        entity_type=AuditEntityType.USER_ROLE,
        entity_id=assignment.id,
        changes={"user_id": userId, "role": role.value},
    ))
    db.commit()
    return sorted(user_role_codes(db, userId))

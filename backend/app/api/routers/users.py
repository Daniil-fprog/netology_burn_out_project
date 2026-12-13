from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.core.security import get_current_user
from app.core.access import require_roles, user_role_codes
from app.core.enum import RoleCode
from app.db.database import get_db
from app.models.user import UserModel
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
    schools = db.query(SchoolModel, TeacherModel.id).outerjoin(
        TeacherModel,
        (TeacherModel.school_id == SchoolModel.id)
        & (TeacherModel.user_id == current_user.id)
        & TeacherModel.is_active.is_(True),
    )
    if RoleCode.SYSTEM_ADMIN not in roles:
        schools = schools.join(
            UserSchoolAccessModel, UserSchoolAccessModel.school_id == SchoolModel.id
        ).filter(UserSchoolAccessModel.user_id == current_user.id)

    return {
        **UserOut.model_validate(current_user, from_attributes=True).model_dump(),
        "roles": sorted(roles),
        "schools": [
            {
                "id": school.id,
                "name": school.name,
                "external_code": school.external_code,
                "teacher_id": teacher_id,
            }
            for school, teacher_id in schools.order_by(SchoolModel.name, SchoolModel.id)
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

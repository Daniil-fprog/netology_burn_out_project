from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.orm import Session

from app.core.security import create_access_token
from app.db.database import get_db
from app.schemas.token import TokenOut
from app.schemas.user import UserLogin
from app.services.user_service import authenticate_user_service


router = APIRouter(prefix="/users", tags=["Auth"])


@router.post("/login", response_model=TokenOut)
def login_user(
    user_data: UserLogin,
    db: Session = Depends(get_db),
):
    """Проверяет логин и пароль и возвращает Bearer JWT для последующих запросов."""

    return _issue_token(user_data, db)


@router.post("/token", response_model=TokenOut)
def login_form(
    form: OAuth2PasswordRequestForm = Depends(),
    db: Session = Depends(get_db),
):
    """Вход из Swagger UI. В поле username укажите логин."""
    if not form.password:
        raise HTTPException(422, "Пароль не может быть пустым")
    return _issue_token(UserLogin(login=form.username, password=form.password), db)


def _issue_token(user_data: UserLogin, db: Session):
    user = authenticate_user_service(user_data, db)

    access_token = create_access_token(data={"sub": str(user.id)})

    return {
        "access_token": access_token,
        "token_type": "bearer",
    }

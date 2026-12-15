from datetime import date, datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


# === Pydantic схемы ===
class UserCreate(BaseModel):
    name: str
    login: str
    password: str
    phone: Optional[str] = None


class UserLogin(BaseModel):
    login: str
    password: str = Field(..., min_length=1, description="Пароль не может быть пустым")

class UserOut(BaseModel):
    id: int
    name: str
    login: str
    phone: Optional[str] = None
    is_active: bool
    # The legacy SQLAlchemy model does not mark these columns as NOT NULL.
    created_at: Optional[datetime]
    updated_at: Optional[datetime]

    model_config = ConfigDict(from_attributes=True)


class SessionSchool(BaseModel):
    id: str
    name: str
    external_code: str | None
    teacher_id: str | None
    archived: bool = False
    started_on: date | None = None
    restore_on: date | None = None


class CurrentUserOut(UserOut):
    time_zone: str
    roles: list[str]
    schools: list[SessionSchool]

"""Schemas for the teacher directory and account linkage."""

from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.common import ORMModel


class TeacherCreate(BaseModel):
    user_id: int | None = None
    external_id: str = Field(min_length=1, max_length=80)
    full_name: str | None = Field(default=None, max_length=255)
    subject: str = Field(min_length=1, max_length=150)


class TeacherTransfer(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    school_id: str = Field(min_length=1, max_length=36)
    external_id: str = Field(min_length=1, max_length=80)
    subject: str = Field(min_length=1, max_length=150)
    transfer_date: date


class TeacherOut(ORMModel):
    id: str
    school_id: str
    user_id: int | None
    external_id: str
    full_name: str | None
    subject: str
    is_active: bool
    started_on: date | None
    ended_on: date | None
    previous_periods: list[dict[str, str]]
    created_at: datetime
    updated_at: datetime

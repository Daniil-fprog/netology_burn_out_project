"""Schemas for schools."""

from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.common import ORMModel


class SchoolCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=255)
    external_code: str | None = Field(default=None, min_length=1, max_length=80)


class SchoolOut(ORMModel):
    id: str
    name: str
    external_code: str | None
    created_at: datetime
    updated_at: datetime

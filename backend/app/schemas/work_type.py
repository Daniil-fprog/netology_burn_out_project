"""Schemas for the shared work-type directory."""

from datetime import datetime
from decimal import Decimal

from pydantic.json_schema import SkipJsonSchema
from pydantic import BaseModel, field_validator, Field

from app.schemas.common import ORMModel


class WorkTypeCreate(BaseModel):
    code: str = Field(min_length=1, max_length=80, pattern=r"^[a-z0-9_\-]+$")
    name: str = Field(min_length=1, max_length=255)
    category_group: str = Field(min_length=1, max_length=120)
    complexity_weight: Decimal = Field(
        default=Decimal("0"),
        ge=0,
        le=1,
        max_digits=5,
        decimal_places=4,
    )
    requires_comment: bool = False
    description: str | None = None


class WorkTypeUpdate(BaseModel):
    name: str | SkipJsonSchema[None] = Field(default=None, min_length=1, max_length=255)
    category_group: str | SkipJsonSchema[None] = Field(default=None, min_length=1, max_length=120)
    complexity_weight: Decimal | SkipJsonSchema[None] = Field(
        default=None,
        ge=0,
        le=1,
        max_digits=5,
        decimal_places=4,
    )
    requires_comment: bool | SkipJsonSchema[None] = None
    is_active: bool | SkipJsonSchema[None] = None
    description: str | None = None

    @field_validator("name", "category_group", "complexity_weight", "requires_comment", "is_active", mode="before")
    @classmethod
    def reject_explicit_null(cls, value):
        if value is None:
            raise ValueError("Поле нельзя обнулить")
        return value


class WorkTypeOut(ORMModel):
    id: str
    code: str
    name: str
    category_group: str
    complexity_weight: Decimal
    requires_comment: bool
    is_active: bool
    description: str | None
    archived_at: datetime | None
    created_at: datetime
    updated_at: datetime

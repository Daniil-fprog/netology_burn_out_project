"""Schemas for daily actual work entries."""

from datetime import date, datetime
from decimal import Decimal

from pydantic.json_schema import SkipJsonSchema
from pydantic import BaseModel, field_validator, ConfigDict, Field, model_validator

from app.core.enum import DailyLogStatus, DayType, WorkLocation
from app.schemas.common import ORMModel


class ActualWorkEntryCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    work_type_id: str
    duration_hours: Decimal = Field(gt=0, max_digits=10, decimal_places=4)
    location: WorkLocation
    comment: str | None = Field(default=None, max_length=3000)

    @model_validator(mode="after")
    def entry_not_longer_than_day(self):
        if self.duration_hours > Decimal("24"):
            raise ValueError("one actual entry cannot exceed 24 hours")
        return self


class ActualWorkEntryOut(ORMModel):
    id: str
    daily_log_id: str
    work_type_id: str
    duration_hours: Decimal
    location: WorkLocation
    comment: str | None
    created_by: int | None
    updated_by: int | None
    created_at: datetime
    updated_at: datetime


class ActualPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    day_type: DayType | SkipJsonSchema[None] = None
    status: DailyLogStatus | SkipJsonSchema[None] = None
    comment: str | None = Field(default=None, max_length=3000)
    entries: list[ActualWorkEntryCreate] | None = None

    @field_validator("day_type", "status", mode="before")
    @classmethod
    def reject_explicit_null(cls, value):
        if value is None:
            raise ValueError("Поле нельзя обнулить")
        return value

    @model_validator(mode="after")
    def total_does_not_exceed_day(self):
        if self.entries is not None:
            total = sum(
                (entry.duration_hours for entry in self.entries),
                start=Decimal("0"),
            )
            if total > Decimal("24"):
                raise ValueError("total actual workload cannot exceed 24 hours per day")
        return self


class DailyWorkLogCreate(BaseModel):
    teacher_id: str
    work_date: date
    day_type: DayType
    status: DailyLogStatus = DailyLogStatus.NOT_STARTED
    comment: str | None = Field(default=None, max_length=3000)
    entries: list[ActualWorkEntryCreate] = Field(default_factory=list)

    @model_validator(mode="after")
    def total_does_not_exceed_day(self):
        total = sum(
            (entry.duration_hours for entry in self.entries),
            start=Decimal("0"),
        )
        if total > Decimal("24"):
            raise ValueError("total actual workload cannot exceed 24 hours per day")
        return self


class DailyWorkLogOut(ORMModel):
    id: str
    teacher_id: str
    work_date: date
    day_type: DayType
    status: DailyLogStatus
    comment: str | None
    completed_at: datetime | None
    completed_by: int | None
    entries: list[ActualWorkEntryOut]
    created_at: datetime
    updated_at: datetime

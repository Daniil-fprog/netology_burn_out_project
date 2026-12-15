"""Public response contracts for the school, journal and survey endpoints."""

from datetime import date, datetime
from typing import Any, Generic, TypeVar

from pydantic import BaseModel, ConfigDict

from app.core.enum import (
    DailyLogStatus, DayType, SurveyCadence, SurveyResponseStatus,
    SurveyTemplateStatus, WorkLocation,
)

T = TypeVar("T")


class Page(BaseModel, Generic[T]):
    page: int
    page_size: int
    total: int
    items: list[T]


class School(BaseModel):
    id: str
    name: str
    external_code: str | None


class Membership(BaseModel):
    id: str
    user_id: int
    school_id: str


class Colleague(BaseModel):
    full_name: str | None
    subject: str


class Teacher(Colleague):
    id: str
    user_id: int | None
    external_id: str
    is_active: bool


class TeacherDetails(Teacher):
    started_on: date
    ended_on: date | None
    restore_on: date | None
    archive_reason: str | None = None
    previous_periods: list[dict[str, str | None]] = []


class Transfer(BaseModel):
    id: str
    school_id: str
    started_on: date


class PeriodChange(BaseModel):
    id: str
    is_active: bool
    restore_on: date | None


class SurveyInfo(BaseModel):
    code: str
    version: str
    title: str
    cadence: SurveyCadence
    estimated_minutes: int
    status: SurveyTemplateStatus
    is_current: bool | None
    available_on: date | None = None
    available_until: datetime | None = None


class Question(BaseModel):
    model_config = ConfigDict(extra="allow")
    id: str
    title: str
    type: str
    required: bool = False


class Template(BaseModel):
    model_config = ConfigDict(extra="allow")
    code: str
    version: str
    title: str
    cadence: SurveyCadence
    questions: list[Question]


class ImportResult(BaseModel):
    templates: int
    created: int | None = None
    valid: bool | None = None
    questions: int | None = None


class TextAnalysis(BaseModel):
    id: str
    answer_id: str
    question_code: str
    status: str
    model_name: str
    model_version: str
    schema_version: str
    result: dict[str, Any] | None
    error_code: str | None
    analyzed_at: datetime | None


class Response(BaseModel):
    id: str
    school_id: str
    teacher_id: str
    survey_code: str
    survey_version: str
    cadence: SurveyCadence
    assessment_date: date
    period_start: date
    period_end: date
    comment_reference_date: date
    status: SurveyResponseStatus
    source: str
    consent_given: bool
    consented_at: datetime | None
    withdrawn_at: datetime | None
    consent_revoked_at: datetime | None
    approved_at: datetime | None
    lock_version: int
    created_at: datetime
    updated_at: datetime
    answers: dict[str, Any]
    text_analyses: list[TextAnalysis]


class SavedResponse(Response):
    answers_saved: int


class Counts(BaseModel):
    daily: int
    weekly: int
    monthly: int


class TeacherCompletion(BaseModel):
    teacher_id: str
    teacher_key: str
    completed: int
    by_cadence: Counts
    expected: Counts


class Completion(BaseModel):
    date_from: date
    date_to: date
    items: list[TeacherCompletion]


class Entry(BaseModel):
    work_type_id: str
    duration_hours: float
    location: WorkLocation


class Workload(BaseModel):
    actual_total_hours: float
    day_type: DayType
    at_school_hours: float
    at_home_hours: float
    other_hours: float
    entries: list[Entry]
    status: DailyLogStatus
    source: str


class WellbeingDay(BaseModel):
    date: date
    workload: Workload | None
    surveys: list[Response]


class JournalEntry(Entry):
    id: str
    comment: str | None = None


class Actual(BaseModel):
    # Additional actual_<work type>_hours fields are computed by daily_dict.
    model_config = ConfigDict(extra="allow")
    id: str
    version: str
    status: DailyLogStatus
    total_hours: float
    total_complete: bool
    entries: list[JournalEntry]
    at_school_hours: float
    at_home_hours: float
    comment: str | None = None


class Metrics(BaseModel):
    at_home_share: float | None
    week_start: date


class Comparison(BaseModel):
    hours: float
    reference: float
    delta: float
    ratio: float | None
    label: str


class Journal(BaseModel):
    teacher_id: str
    external_teacher_id: str
    work_date: date
    day_type: DayType
    actual: Actual
    metrics: Metrics


class JournalRow(Journal):
    comparison: Comparison | None


class Summary(BaseModel):
    actual_hours: float
    weekend_hours: float
    observed_days: int
    completed_days: int


class ReferenceSettings(BaseModel):
    hours_per_day: float
    excluded_day_types: list[DayType]


class JournalPage(Page[JournalRow]):
    date_from: date
    date_to: date
    reference_settings: ReferenceSettings
    comparison: Comparison | None
    summary: Summary


EXPORT_RESPONSES = {
    200: {
        "description": "Скачиваемый файл в выбранном формате",
        "content": {
            "application/json": {"schema": {"type": "array", "items": {"type": "object"}}},
            "text/csv": {"schema": {"type": "string"}},
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {
                "schema": {"type": "string", "format": "binary"},
            },
        },
    },
}

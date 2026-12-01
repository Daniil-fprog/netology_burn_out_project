"""Schemas for versioned surveys and answers."""

from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.core.enum import (
    SurveyCadence,
    SurveyNLPAnalysisStatus,
    SurveyQuestionType,
    SurveyResponseStatus,
    SurveySource,
    SurveyTemplateStatus,
)
from app.schemas.common import ORMModel


class SurveyResponseRequest(BaseModel):
    survey_code: str
    survey_version: str | None = None
    assessment_date: date
    period_start: date
    period_end: date
    comment_reference_date: date | None = None
    source: SurveySource = SurveySource.WEB_FORM
    client_request_id: str | None = None
    consent_given: Literal[True]
    answers: dict[str, Any] = Field(min_length=1)


class SurveyStatusUpdate(BaseModel):
    status: Literal[
        SurveyResponseStatus.APPROVED,
        SurveyResponseStatus.DEACTIVATED,
    ]


class SurveyCorrectionRequest(BaseModel):
    description: str = Field(min_length=1, max_length=1000)
    answers: dict[str, Any] = Field(min_length=1)


class SurveyTemplateOut(ORMModel):
    id: str
    code: str
    version: str
    title: str
    cadence: SurveyCadence
    locale: str
    estimated_minutes: int
    definition_jsonb: dict[str, Any]
    content_hash: str
    status: SurveyTemplateStatus
    is_current: bool | None
    published_at: datetime | None
    created_at: datetime
    updated_at: datetime


class SurveyQuestionOut(ORMModel):
    id: str
    template_id: str
    code: str
    title: str
    type: SurveyQuestionType
    position: int
    required: bool
    settings_jsonb: dict[str, Any]
    created_at: datetime


class SurveyAnswerOut(ORMModel):
    id: str
    response_id: str
    question_id: str
    value_jsonb: Any
    created_at: datetime
    updated_at: datetime


class SurveyNLPAnalysisOut(ORMModel):
    id: str
    response_id: str
    answer_id: str
    status: SurveyNLPAnalysisStatus
    model_name: str
    model_version: str
    preprocessing_version: str
    schema_version: str
    result_jsonb: dict[str, Any] | None
    error_code: str | None
    attempt_count: int
    stale: bool
    analyzed_at: datetime | None
    created_at: datetime
    updated_at: datetime


class SurveyResponseOut(ORMModel):
    id: str
    school_id: str
    teacher_id: str
    template_id: str
    cadence: SurveyCadence
    assessment_date: date
    period_start: date
    period_end: date
    comment_reference_date: date
    status: SurveyResponseStatus
    source: SurveySource
    consent_given: bool
    consented_at: datetime | None
    approved_at: datetime | None
    client_request_id: str | None
    lock_version: int
    answers: list[SurveyAnswerOut] = Field(default_factory=list)
    analyses: list[SurveyNLPAnalysisOut] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime

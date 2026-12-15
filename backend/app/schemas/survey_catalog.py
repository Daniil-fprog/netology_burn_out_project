"""Проверка каталога перед публикацией версий анкет."""

from typing import Annotated, Literal

from pydantic import BaseModel, Field, StrictBool, StrictInt, model_validator

from app.core.enum import SurveyCadence, SurveyQuestionType


NonBlank = Annotated[str, Field(pattern=r"\S")]


class Question(BaseModel):
    id: NonBlank = Field(max_length=100)
    title: NonBlank
    required: StrictBool = False


class Scale(Question):
    type: Literal[SurveyQuestionType.INTEGER_SCALE]
    min: StrictInt = 1
    max: StrictInt = 5
    step: StrictInt = Field(default=1, gt=0)

    @model_validator(mode="after")
    def check_range(self):
        if self.min > self.max:
            raise ValueError("Минимум шкалы превышает максимум")
        return self


class Option(BaseModel):
    value: NonBlank
    label: NonBlank


class Choice(Question):
    type: Literal[SurveyQuestionType.SINGLE_CHOICE]
    options: list[Option] = Field(min_length=1)

    @model_validator(mode="after")
    def unique_options(self):
        if len({item.value for item in self.options}) != len(self.options):
            raise ValueError("Повтор значения варианта ответа")
        return self


class Text(Question):
    type: Literal[SurveyQuestionType.LONG_TEXT]
    min_length: StrictInt = Field(default=0, ge=0)
    max_length: StrictInt = Field(default=3000, ge=0)

    @model_validator(mode="after")
    def check_length(self):
        if self.min_length > self.max_length:
            raise ValueError("Минимальная длина превышает максимальную")
        return self


class SurveyDefinition(BaseModel):
    code: NonBlank = Field(max_length=80)
    version: NonBlank = Field(max_length=32)
    title: NonBlank = Field(max_length=250)
    cadence: SurveyCadence
    locale: NonBlank = Field(default="ru-RU", max_length=12)
    estimated_minutes: StrictInt = Field(gt=0, le=2147483647)
    questions: list[Annotated[Scale | Choice | Text, Field(discriminator="type")]] = Field(
        min_length=1, max_length=32767
    )

    @model_validator(mode="after")
    def unique_questions(self):
        if len({q.id for q in self.questions}) != len(self.questions):
            raise ValueError("Повтор идентификатора вопроса")
        return self


class SurveyCatalog(BaseModel):
    surveys: list[SurveyDefinition] = Field(min_length=1)

    @model_validator(mode="after")
    def unique_versions(self):
        if len({(s.code, s.version) for s in self.surveys}) != len(self.surveys):
            raise ValueError("Повтор кода и версии анкеты")
        return self

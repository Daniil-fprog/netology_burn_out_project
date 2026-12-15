import hashlib
import json
from calendar import monthrange
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.core.enum import (
    SurveyCadence,
    SurveyQuestionType,
    SurveyTemplateStatus,
)
from app.core.config import APP_TIMEZONE, SURVEY_WEEKDAY
from app.schemas.survey_catalog import SurveyCatalog
from app.models import (
    SurveyQuestionModel,
    SurveyResponseModel,
    SurveyTemplateModel,
)


CATALOG_FILE = (
    Path(__file__).resolve().parent.parent / "data" / "teacher_wellbeing_surveys.json"
)


def canonical_hash(value: dict) -> str:
    """Вычисляет стабильный SHA-256 хеш JSON-описания шаблона опроса."""

    return hashlib.sha256(
        json.dumps(
            value, ensure_ascii=False, sort_keys=True, separators=(",", ":")
        ).encode()
    ).hexdigest()


def seed_surveys(
    db: Session, catalog: dict | None = None, *, dry_run: bool = False
) -> dict:
    """Загружает новые версии шаблонов опросов без изменения опубликованных версий."""

    if catalog is None:
        catalog = json.loads(CATALOG_FILE.read_text(encoding="utf-8"))

    try:
        SurveyCatalog.model_validate(catalog)
    except ValidationError as exc:
        error = exc.errors(include_input=False, include_url=False)[0]
        path = ".".join(map(str, error["loc"])) or "surveys"
        raise HTTPException(422, f"Неверный каталог опросов ({path}): {error['msg']}") from exc

    # Хеш учитывает исходный JSON со всеми дополнительными настройками.
    definitions = catalog["surveys"]
    pending = []
    for definition in definitions:
        code, version = definition["code"], definition["version"]
        digest = canonical_hash(definition)
        existing = (
            db.query(SurveyTemplateModel).filter_by(code=code, version=version).first()
        )

        if existing:
            if existing.content_hash != digest:
                raise HTTPException(
                    status_code=409,
                    detail=f"Опубликованная версия {code}/{version} имеет другой hash",
                )
            continue

        pending.append((definition, digest))

    if dry_run:
        return {
            "valid": True,
            "templates": len(definitions),
            "questions": sum(len(item["questions"]) for item in definitions),
        }

    for definition, digest in pending:
        code, version = definition["code"], definition["version"]
        db.query(SurveyTemplateModel).filter_by(code=code, is_current=True).update(
            {"is_current": None}
        )

        template = SurveyTemplateModel(
            code=code,
            version=version,
            title=definition["title"],
            cadence=definition["cadence"],
            locale=definition.get("locale", "ru-RU"),
            estimated_minutes=definition["estimated_minutes"],
            definition_jsonb=definition,
            content_hash=digest,
            status=SurveyTemplateStatus.PUBLISHED,
            is_current=True,
            published_at=datetime.now(timezone.utc),
        )

        db.add(template)
        db.flush()

        for position, question in enumerate(definition["questions"], 1):
            settings = {
                k: v
                for k, v in question.items()
                if k not in {"id", "title", "type", "required"}
            }

            db.add(
                SurveyQuestionModel(
                    template_id=template.id,
                    code=question["id"],
                    title=question["title"],
                    type=question["type"],
                    position=position,
                    required=question.get("required", False),
                    settings_jsonb=settings,
                )
            )

    db.commit()
    return {"created": len(pending), "templates": len(definitions)}


def get_template(
    db: Session,
    code: str,
    version: str | None = None,
    *,
    include_all_statuses: bool = False,
) -> SurveyTemplateModel:
    """Возвращает шаблон по коду, версии и разрешённым статусам."""

    query = db.query(SurveyTemplateModel).filter_by(code=code)
    if not include_all_statuses:
        query = query.filter_by(status=SurveyTemplateStatus.PUBLISHED)
    query = (
        query.filter_by(version=version)
        if version is not None
        else query.filter_by(is_current=True)
    )
    template = query.first()
    if template is None:
        raise HTTPException(status_code=404, detail="Опрос не найден")
    return template


def get_response(
    db: Session, school_id: str, response_id: str, *, lock: bool = False
) -> SurveyResponseModel:
    """Находит ответ на опрос в заданной школе или возвращает ошибку 404."""

    query = db.query(SurveyResponseModel).filter_by(id=response_id, school_id=school_id)
    response = (query.with_for_update() if lock else query).first()
    if response is None:
        raise HTTPException(status_code=404, detail="Ответ не найден")
    return response


def current_local_date() -> date:
    """Возвращает текущую бизнес-дату проекта."""

    return datetime.now(ZoneInfo(APP_TIMEZONE)).date()


def survey_open(cadence: str, day: date) -> bool:
    if cadence == SurveyCadence.DAILY:
        return True
    if day.weekday() != SURVEY_WEEKDAY:
        return False
    return cadence == SurveyCadence.WEEKLY or (
        cadence == SurveyCadence.MONTHLY and day.day + 7 > monthrange(day.year, day.month)[1]
    )


def require_survey_open(cadence: str, day: date, period_start: date | None = None) -> None:
    if not survey_open(cadence, day):
        when = "по пятницам" if cadence == SurveyCadence.WEEKLY else "в последнюю пятницу месяца"
        raise HTTPException(403, f"Эту анкету можно заполнить и отправить только {when}")
    if period_start and cadence != SurveyCadence.DAILY:
        if calculate_survey_period(cadence, day)[0] != period_start:
            raise HTTPException(409, "Период этого черновика уже закончился")


def calculate_survey_period(
    cadence: SurveyCadence | str,
    assessment_date: date,
) -> tuple[date, date]:
    """Рассчитывает календарные границы периода опроса."""

    try:
        cadence = SurveyCadence(cadence)
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail="Неизвестная периодичность опроса",
        ) from exc

    if cadence == SurveyCadence.DAILY:
        return assessment_date, assessment_date
    if cadence == SurveyCadence.WEEKLY:
        period_start = assessment_date - timedelta(days=assessment_date.weekday())
        return period_start, period_start + timedelta(days=6)

    period_start = assessment_date.replace(day=1)
    period_end = assessment_date.replace(
        day=monthrange(assessment_date.year, assessment_date.month)[1]
    )
    return period_start, period_end


def validate_answers(
    questions: list[SurveyQuestionModel], answers: dict[str, Any], require_complete: bool
) -> dict[SurveyQuestionModel, Any]:
    """Проверяет полноту, типы и ограничения ответов по настройкам вопросов."""

    by_code = {q.code: q for q in questions}
    unknown = set(answers) - set(by_code)
    if unknown:
        raise HTTPException(
            status_code=422,
            detail=f"Неизвестные question_code: {', '.join(sorted(unknown))}",
        )
    if require_complete:
        missing = [q.code for q in questions if q.required and q.code not in answers]
        if missing:
            raise HTTPException(
                status_code=422,
                detail=f"Нет обязательных ответов: {', '.join(missing)}",
            )
    result = {}
    for code, value in answers.items():
        q, settings = by_code[code], by_code[code].settings_jsonb
        if q.type == SurveyQuestionType.INTEGER_SCALE:
            if isinstance(value, bool) or not isinstance(value, int):
                raise HTTPException(
                    status_code=422, detail=f"{code}: ожидается целое число"
                )
            if (
                value < settings.get("min", 1)
                or value > settings.get("max", 5)
                or (value - settings.get("min", 1)) % settings.get("step", 1)
            ):
                raise HTTPException(
                    status_code=422, detail=f"{code}: значение вне шкалы"
                )
        elif q.type == SurveyQuestionType.SINGLE_CHOICE:
            allowed = {o["value"] for o in settings.get("options", [])}
            if not isinstance(value, str) or value not in allowed:
                raise HTTPException(
                    status_code=422, detail=f"{code}: недопустимый вариант"
                )
        elif q.type == SurveyQuestionType.LONG_TEXT:
            if not isinstance(value, str):
                raise HTTPException(status_code=422, detail=f"{code}: ожидается строка")
            value = value.strip()
            if len(value) < settings.get("min_length", 0) or len(value) > settings.get(
                "max_length", 3000
            ):
                raise HTTPException(
                    status_code=422, detail=f"{code}: неверная длина текста"
                )
        else:
            raise HTTPException(status_code=422, detail=f"{code}: неподдерживаемый тип")
        result[q] = value
    return result


def response_dict(response: SurveyResponseModel, include_comments: bool = False) -> dict:
    """Формирует безопасное API-представление прохождения опроса и NLP-анализа."""

    answers = {}
    if response.consent_revoked_at:
        include_comments = False
    for item in (() if response.consent_revoked_at else response.answers):
        if (
            not include_comments
            and item.question.type == SurveyQuestionType.LONG_TEXT
        ):
            continue
        answers[item.question.code] = item.value_jsonb
    analyses = [
        {
            "id": item.id,
            "answer_id": item.answer_id,
            "question_code": item.answer.question.code,
            "status": item.status,
            "model_name": item.model_name,
            "model_version": item.model_version,
            "schema_version": item.schema_version,
            "result": item.result_jsonb,
            "error_code": item.error_code,
            "analyzed_at": item.analyzed_at,
        }
        for item in (response.analyses if include_comments else ())
        if not item.stale
    ]
    return {
        "id": response.id,
        "school_id": response.school_id,
        "teacher_id": response.teacher_id,
        "survey_code": response.template.code,
        "survey_version": response.template.version,
        "cadence": response.cadence,
        "assessment_date": response.assessment_date,
        "period_start": response.period_start,
        "period_end": response.period_end,
        "comment_reference_date": response.comment_reference_date,
        "status": response.status,
        "source": response.source,
        "consent_given": response.consent_given,
        "consented_at": response.consented_at,
        "withdrawn_at": response.withdrawn_at,
        "consent_revoked_at": response.consent_revoked_at,
        "approved_at": response.approved_at,
        "lock_version": response.lock_version,
        "created_at": response.created_at,
        "updated_at": response.updated_at,
        "answers": answers,
        "text_analyses": analyses,
    }


"""Redis queue integration for long-text survey sentiment analysis."""

import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import (
    NLP_PROCESSING_TIMEOUT_SECONDS,
    NLP_QUEUE_NAME,
    REDIS_URL,
)
from app.core.enum import SurveyNLPAnalysisStatus, SurveyQuestionType
from app.db.database import engine
from app.models import SurveyAnswerModel, SurveyNLPAnalysisModel, SurveyResponseModel
from app.services.sentiment_service import (
    MODEL_NAME,
    MODEL_VERSION,
    PREPROCESSING_VERSION,
    predict_sentiment,
)
from app.services.translation_service import translate_to_english


SCHEMA_VERSION = "sentiment-v1"
logger = logging.getLogger(__name__)


def create_text_analysis_task(
    db: Session,
    response: SurveyResponseModel,
    answer: SurveyAnswerModel,
) -> SurveyNLPAnalysisModel | None:
    """Создаёт отложенную задачу анализа для непустого развёрнутого ответа."""

    text = answer.value_jsonb
    if (
        answer.question.type != SurveyQuestionType.LONG_TEXT
        or not isinstance(text, str)
        or not text.strip()
    ):
        return None

    db.query(SurveyNLPAnalysisModel).filter_by(
        response_id=response.id,
        answer_id=answer.id,
        stale=False,
    ).update({"stale": True}, synchronize_session=False)

    analysis = SurveyNLPAnalysisModel(
        response_id=response.id,
        answer_id=answer.id,
        status=SurveyNLPAnalysisStatus.PENDING,
        model_name=MODEL_NAME,
        model_version=MODEL_VERSION,
        preprocessing_version=PREPROCESSING_VERSION,
        schema_version=SCHEMA_VERSION,
        attempt_count=0,
    )
    db.add(analysis)
    db.flush()
    return analysis


def process_text_analysis_task(
    analysis_id: str,
    bind: Engine | None = None,
) -> None:
    """Обрабатывает задачу NLP и сохраняет её статус и эмоциональную оценку."""

    worker_session = sessionmaker(bind=bind or engine, expire_on_commit=False)
    db = worker_session()
    try:
        claimed_at = datetime.now(timezone.utc)
        claimed = (
            db.query(SurveyNLPAnalysisModel)
            .filter(
                SurveyNLPAnalysisModel.id == analysis_id,
                SurveyNLPAnalysisModel.status == SurveyNLPAnalysisStatus.PENDING,
                SurveyNLPAnalysisModel.stale.is_(False),
            )
            .update(
                {
                    "status": SurveyNLPAnalysisStatus.PROCESSING,
                    "attempt_count": SurveyNLPAnalysisModel.attempt_count + 1,
                    "updated_at": claimed_at,
                },
                synchronize_session=False,
            )
        )
        db.commit()
        if claimed != 1:
            return

        analysis = db.get(SurveyNLPAnalysisModel, analysis_id)
        if analysis.stale:
            return
        text = analysis.answer.value_jsonb
        if not isinstance(text, str) or not text.strip():
            analysis.status = SurveyNLPAnalysisStatus.FAILED
            analysis.error_code = "EmptyText"
            db.commit()
            return

        translated = translate_to_english(text)
        db.refresh(analysis)
        if analysis.stale:
            return
        result = predict_sentiment(translated)

        db.refresh(analysis, with_for_update=True)
        if analysis.stale:
            return
        analysis.result_jsonb = result
        analysis.status = SurveyNLPAnalysisStatus.COMPLETED
        analysis.error_code = None
        analysis.analyzed_at = datetime.now(timezone.utc)
        db.commit()
    except Exception as exc:
        db.rollback()
        analysis = db.get(SurveyNLPAnalysisModel, analysis_id)
        if analysis is not None and not analysis.stale:
            analysis.status = SurveyNLPAnalysisStatus.FAILED
            analysis.error_code = type(exc).__name__[:80]
            db.commit()
    finally:
        db.close()


def get_redis_client():
    """Создаёт клиент Redis для очереди фонового NLP-анализа."""

    from redis import Redis

    return Redis.from_url(REDIS_URL, decode_responses=True)


def enqueue_text_analysis(analysis_id: str) -> bool:
    """Добавляет ID сохранённой NLP-задачи в очередь Redis."""

    try:
        redis_client = get_redis_client()
        queued = redis_client.eval(
            """
            if redis.call('SADD', KEYS[1], ARGV[1]) == 1 then
                redis.call('RPUSH', KEYS[2], ARGV[1])
                return 1
            end
            return 0
            """,
            2,
            f"{NLP_QUEUE_NAME}:queued",
            NLP_QUEUE_NAME,
            analysis_id,
        )
    except Exception:
        logger.exception(
            "Не удалось добавить NLP-задачу %s в Redis; она останется pending",
            analysis_id,
        )
        return False
    return bool(queued)


def resume_text_analysis_queue(db: Session) -> int:
    """Возвращает незавершённые актуальные NLP-задачи в очередь после перезапуска."""

    processing_deadline = datetime.now(timezone.utc) - timedelta(
        seconds=NLP_PROCESSING_TIMEOUT_SECONDS
    )
    pending = (
        db.query(SurveyNLPAnalysisModel)
        .filter(
            SurveyNLPAnalysisModel.status == SurveyNLPAnalysisStatus.PENDING,
            SurveyNLPAnalysisModel.stale.is_(False),
        )
        .all()
    )
    expired = (
        db.query(SurveyNLPAnalysisModel)
        .filter(
            SurveyNLPAnalysisModel.status == SurveyNLPAnalysisStatus.PROCESSING,
            SurveyNLPAnalysisModel.stale.is_(False),
            SurveyNLPAnalysisModel.updated_at < processing_deadline,
        )
        .all()
    )
    for analysis in expired:
        analysis.status = SurveyNLPAnalysisStatus.PENDING
    db.commit()

    analyses = [*pending, *expired]
    for analysis in analyses:
        enqueue_text_analysis(analysis.id)
    return len(analyses)

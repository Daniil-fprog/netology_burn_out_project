"""Queue long-text survey answers and persist sentiment results."""

import logging
from concurrent.futures import Future, ThreadPoolExecutor
from datetime import datetime, timezone

from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import NLP_QUEUE_WORKERS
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
_analysis_executor = ThreadPoolExecutor(
    max_workers=NLP_QUEUE_WORKERS,
    thread_name_prefix="survey-nlp",
)


def create_text_analysis_task(
    db: Session,
    response: SurveyResponseModel,
    answer: SurveyAnswerModel,
) -> SurveyNLPAnalysisModel | None:
    """Создаёт отложенную задачу анализа для непустого развёрнутого ответа."""

    text = answer.value_jsonb
    if answer.question.type != "long_text" or not isinstance(text, str) or not text.strip():
        return None

    db.query(SurveyNLPAnalysisModel).filter_by(
        response_id=response.id,
        answer_id=answer.id,
        stale=False,
    ).update({"stale": True}, synchronize_session=False)

    analysis = SurveyNLPAnalysisModel(
        response_id=response.id,
        answer_id=answer.id,
        status="pending",
        model_name=MODEL_NAME,
        model_version=MODEL_VERSION,
        preprocessing_version=PREPROCESSING_VERSION,
        schema_version=SCHEMA_VERSION,
        attempt_count=1,
    )
    db.add(analysis)
    db.flush()
    return analysis


def process_text_analysis_task(analysis_id: str, bind: Engine) -> None:
    """Обрабатывает задачу NLP и сохраняет её статус и эмоциональную оценку."""

    worker_session = sessionmaker(bind=bind, expire_on_commit=False)
    db = worker_session()
    try:
        analysis = db.get(SurveyNLPAnalysisModel, analysis_id)
        if analysis is None or analysis.stale or analysis.status != "pending":
            return

        text = analysis.answer.value_jsonb
        if not isinstance(text, str) or not text.strip():
            analysis.status = "failed"
            analysis.error_code = "EmptyText"
            db.commit()
            return

        analysis.status = "processing"
        db.commit()

        translated = translate_to_english(text)
        result = predict_sentiment(translated)

        db.refresh(analysis)
        if analysis.stale:
            return
        analysis.result_jsonb = result
        analysis.status = "completed"
        analysis.error_code = None
        analysis.analyzed_at = datetime.now(timezone.utc)
        db.commit()
    except Exception as exc:
        db.rollback()
        analysis = db.get(SurveyNLPAnalysisModel, analysis_id)
        if analysis is not None and not analysis.stale:
            analysis.status = "failed"
            analysis.error_code = type(exc).__name__[:80]
            db.commit()
    finally:
        db.close()


def _log_task_failure(future: Future) -> None:
    """Записывает в журнал необработанную ошибку фонового worker-потока."""

    exception = future.exception()
    if exception is not None:
        logger.error(
            "Unhandled survey NLP queue error: %s",
            exception,
            exc_info=(type(exception), exception, exception.__traceback__),
        )


def enqueue_text_analysis(analysis_id: str, bind: Engine) -> None:
    """Добавляет сохранённую NLP-задачу во внутреннюю фоновую очередь."""

    future = _analysis_executor.submit(process_text_analysis_task, analysis_id, bind)
    future.add_done_callback(_log_task_failure)


def resume_text_analysis_queue(db: Session) -> int:
    """Возвращает незавершённые актуальные NLP-задачи в очередь после перезапуска."""

    analyses = (
        db.query(SurveyNLPAnalysisModel)
        .filter(
            SurveyNLPAnalysisModel.status.in_(["pending", "processing"]),
            SurveyNLPAnalysisModel.stale.is_(False),
        )
        .all()
    )
    for analysis in analyses:
        analysis.status = "pending"
    db.commit()

    bind = db.get_bind()
    for analysis in analyses:
        enqueue_text_analysis(analysis.id, bind)
    return len(analyses)

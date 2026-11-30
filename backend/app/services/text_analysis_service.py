"""Analyze long-text survey answers and persist versioned results."""

from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app.models import SurveyAnswerModel, SurveyNLPAnalysisModel, SurveyResponseModel
from app.services.sentiment_service import (
    MODEL_NAME,
    MODEL_VERSION,
    PREPROCESSING_VERSION,
    predict_sentiment,
)
from app.services.translation_service import translate_to_english


SCHEMA_VERSION = "sentiment-v1"


def analyze_text_answer(
    db: Session,
    response: SurveyResponseModel,
    answer: SurveyAnswerModel,
) -> SurveyNLPAnalysisModel | None:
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
        status="processing",
        model_name=MODEL_NAME,
        model_version=MODEL_VERSION,
        preprocessing_version=PREPROCESSING_VERSION,
        schema_version=SCHEMA_VERSION,
        attempt_count=1,
    )
    db.add(analysis)
    db.flush()

    try:
        translated = translate_to_english(text)
        analysis.result_jsonb = predict_sentiment(translated)
        analysis.status = "completed"
        analysis.analyzed_at = datetime.now(timezone.utc)
    except Exception as exc:
        analysis.status = "failed"
        analysis.error_code = type(exc).__name__[:80]

    return analysis

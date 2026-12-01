"""Sentiment inference backed by the trained TF-IDF model."""

import re
from functools import lru_cache

import joblib

from app.core.config import SENTIMENT_MODEL_PATH


MODEL_NAME = "tfidf-logistic-regression"
MODEL_VERSION = "1.0"
PREPROCESSING_VERSION = "latin-clean-v1"


def clean_text(text: str) -> str:
    """Нормализует английский текст перед передачей sentiment-модели."""

    text = text.lower()
    text = re.sub(r"http\S+", "", text)
    text = re.sub(r"@\w+", "", text)
    text = re.sub(r"[^a-z\s]", "", text)
    return re.sub(r"\s+", " ", text).strip()


@lru_cache(maxsize=1)
def get_sentiment_model():
    """Лениво загружает обученную модель тональности и кеширует её в памяти."""

    if not SENTIMENT_MODEL_PATH.is_file():
        raise FileNotFoundError(
            f"Sentiment model is not found: {SENTIMENT_MODEL_PATH}"
        )
    return joblib.load(SENTIMENT_MODEL_PATH)


def calculate_confidence(score: int) -> int:
    """Вычисляет уверенность модели по удалённости оценки от нейтральной зоны."""

    if 35 <= score <= 65:
        return round(abs(score - 50) / 15 * 50)
    if score < 35:
        return round((35 - score) / 35 * 50 + 50)
    return round((score - 65) / 35 * 50 + 50)


def predict_sentiment(text: str) -> dict:
    """Определяет эмоциональную метку, оценку и уверенность для текста."""

    cleaned = clean_text(text)
    if not cleaned:
        raise ValueError("Text is empty after preprocessing")

    model = get_sentiment_model()
    probabilities = model.predict_proba([cleaned])[0]
    classes = list(model.classes_)
    if 1 not in classes:
        raise ValueError(f"Positive class is absent: {classes}")

    score = round(float(probabilities[classes.index(1)]) * 100)
    label = "neutral" if 35 <= score <= 65 else ("negative" if score < 35 else "positive")
    return {
        "sentiment_label": label,
        "sentiment_score": score,
        "model_confidence": calculate_confidence(score),
    }

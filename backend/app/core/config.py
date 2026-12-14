import os
from decimal import Decimal
from pathlib import Path

from app.core.enum import DayType


SECRET_KEY = "test_123"
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = 60 * 24 * 7

BASE_DIR = Path(__file__).resolve().parent.parent.parent
SENTIMENT_MODEL_PATH = Path(
    os.getenv(
        "SENTIMENT_MODEL_PATH",
        BASE_DIR / "train_model" / "models" / "sentiment_model.joblib",
    )
)
TRANSLATION_MODEL_NAME = os.getenv(
    "TRANSLATION_MODEL_NAME", "Helsinki-NLP/opus-mt-ru-en"
)
REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
NLP_QUEUE_NAME = os.getenv("NLP_QUEUE_NAME", "survey-nlp")
NLP_PROCESSING_TIMEOUT_SECONDS = max(
    60,
    int(os.getenv("NLP_PROCESSING_TIMEOUT_SECONDS", "1800")),
)
APP_TIMEZONE = os.getenv("APP_TIMEZONE", "Europe/Moscow")
PSEUDONYM_SECRET = os.getenv("PSEUDONYM_SECRET", SECRET_KEY)

DEFAULT_CORS_ALLOWED_ORIGINS = [
    "http://localhost",
    "http://localhost:8080",
    "http://127.0.0.1",
    "http://127.0.0.1:8080",
    "http://139.100.207.142",
    "http://139.100.207.142:8080",
]

CORS_ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.getenv(
        "CORS_ALLOWED_ORIGINS",
        ",".join(DEFAULT_CORS_ALLOWED_ORIGINS),
    ).split(",")
    if origin.strip()
]

# Рабочее время. Дни недели нумеруются с понедельника (0).
WEEKLY_REFERENCE = 36
WORKDAYS = (0, 1, 2, 3, 4)
HOURS_PER_DAY = Decimal(WEEKLY_REFERENCE) / len(WORKDAYS)
EXCLUDED_DAY_TYPES = (DayType.WEEKEND, DayType.VACATION, DayType.SICK_LEAVE)

# Самочувствие. Первый порог включает умеренную нагрузку, второй — высокую.
SURVEY_WEEKDAY = 4  # Пятница, понедельник — 0.
MIN_ANSWERS = 3
LOW_THRESHOLD = 3
HIGH_THRESHOLD = 4

# Для ресурсных показателей шкала 1–5 разворачивается при расчёте нагрузки.
REVERSE_SCORE_SUM = 1 + 5
RESOURCE_CODES = {
    "recovery_capacity", "control_over_tasks", "weekend_recovery", "work_satisfaction",
    "colleague_support", "meaning_of_work", "professional_effectiveness",
    "work_life_balance", "autonomy", "support_resources",
}

LOAD_CODES = {
    "fatigue_score", "stress_score", "emotional_exhaustion_today", "workload_perception",
    "fatigue_frequency", "emotional_drain_frequency", "work_thoughts_after_hours",
    "sleep_disruption", "unplanned_tasks", "persistent_exhaustion", "morning_dread",
    "emotional_distance", "irritability",
}

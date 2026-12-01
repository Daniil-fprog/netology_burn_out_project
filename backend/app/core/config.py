import os
from pathlib import Path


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

"""Smoke-check the serialized sentiment model on translated English phrases."""

from app.services.sentiment_service import predict_sentiment


SAMPLES = (
    "I feel calm and satisfied with my work today",
    "I am exhausted and overwhelmed by my workload",
)


if __name__ == "__main__":
    for sample in SAMPLES:
        print(sample, predict_sentiment(sample))

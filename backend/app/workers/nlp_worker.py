"""Redis worker для фонового анализа текстовых ответов на опросы."""

import logging
import time

from app.core.config import NLP_QUEUE_NAME
from app.db.database import SessionLocal
from app.services.text_analysis_service import (
    get_redis_client,
    process_text_analysis_task,
    resume_text_analysis_queue,
)


logger = logging.getLogger(__name__)
RECOVERY_INTERVAL_SECONDS = 30


def recover_unfinished_tasks() -> int:
    """Возвращает незавершённые задачи из БД в очередь Redis."""

    db = SessionLocal()
    try:
        return resume_text_analysis_queue(db)
    finally:
        db.close()


def run_worker() -> None:
    """Получает ID задач из Redis и последовательно выполняет NLP-анализ."""

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    redis_client = get_redis_client()
    last_recovery = 0.0

    while True:
        try:
            now = time.monotonic()
            if now - last_recovery >= RECOVERY_INTERVAL_SECONDS:
                recovered = recover_unfinished_tasks()
                if recovered:
                    logger.info("Возвращено в очередь NLP-задач: %s", recovered)
                last_recovery = now

            queued_item = redis_client.blpop(NLP_QUEUE_NAME, timeout=5)
            if queued_item is not None:
                _, analysis_id = queued_item
                redis_client.srem(f"{NLP_QUEUE_NAME}:queued", analysis_id)
                process_text_analysis_task(analysis_id)
        except Exception:
            logger.exception("Ошибка Redis worker; повтор через 5 секунд")
            time.sleep(5)
            redis_client = get_redis_client()


if __name__ == "__main__":
    run_worker()

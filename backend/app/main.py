import asyncio
import logging
from contextlib import asynccontextmanager, suppress
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1 import router as api_v1_router
from app.core.config import APP_TIMEZONE, CORS_ALLOWED_ORIGINS
from app.db.database import SessionLocal, get_db
from app.services.teacher_transfer import activate_due_profiles
from app.services.survey_service import current_local_date
from app.services.text_analysis_service import resume_text_analysis_queue


def _process_returns(day):
    with SessionLocal() as db:
        activate_due_profiles(db, day)


async def _return_scheduler(last_day):
    zone = ZoneInfo(APP_TIMEZONE)
    while True:
        now = datetime.now(zone)
        if now.date() != last_day:
            try:
                await asyncio.to_thread(_process_returns, now.date())
                last_day = now.date()
            except Exception:
                logging.exception("Ошибка автоматического восстановления педагогов")
                await asyncio.sleep(60)
            continue
        midnight = datetime.combine(last_day + timedelta(days=1), time.min, tzinfo=zone)
        # Recheck the clock after system sleep without polling the database.
        await asyncio.sleep(min(60, midnight.timestamp() - now.timestamp()))


@asynccontextmanager
async def lifespan(application: FastAPI):
    """Resume persistent NLP tasks and serve the application."""

    db = SessionLocal()
    try:
        resume_text_analysis_queue(db)
    finally:
        db.close()
    if get_db in application.dependency_overrides:
        yield
        return
    today = current_local_date()
    await asyncio.to_thread(_process_returns, today)
    task = asyncio.create_task(_return_scheduler(today))
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task


# === Инициализация FastAPI ===
app = FastAPI(title="MindMOOD App", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health", tags=["System"])
def health() -> dict[str, str]:
    return {"status": "ok"}


# Versioned application API. Infrastructure health checks stay unversioned.
app.include_router(api_v1_router)

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1 import router as api_v1_router
from app.core.config import CORS_ALLOWED_ORIGINS
from app.db.database import SessionLocal
from app.services.text_analysis_service import resume_text_analysis_queue


@asynccontextmanager
async def lifespan(_: FastAPI):
    """Resume persistent NLP tasks and serve the application."""

    db = SessionLocal()
    try:
        resume_text_analysis_queue(db)
    finally:
        db.close()
    yield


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
def health():
    return {"status": "ok"}


# Versioned application API. Infrastructure health checks stay unversioned.
app.include_router(api_v1_router)

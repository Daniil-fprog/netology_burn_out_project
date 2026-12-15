"""Version 1 application API router."""

from fastapi import APIRouter

from app.api.routers import (
    auth,
    schools,
    surveys,
    teachers,
    users,
    work_types,
    workload,
    workload_analytic,
)


router = APIRouter(prefix="/api/v1")


@router.get("/home", tags=["System"])
def home() -> dict[str, str]:
    return {"message": "FastAPI работает"}


router.include_router(auth.router)
router.include_router(users.router)
router.include_router(schools.router)
router.include_router(teachers.router)
router.include_router(work_types.router)
router.include_router(workload.router)
router.include_router(workload_analytic.router)
router.include_router(surveys.router)

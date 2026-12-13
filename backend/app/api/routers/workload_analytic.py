"""Analytics endpoints combining teacher workload and survey responses."""

from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session, selectinload

from app.core.access import (
    SURVEY_ROLES,
    find_user_teacher_in_school,
    get_teacher_id_filter,
    get_teacher_in_school,
    require_school_access,
    require_teacher_access,
)
from app.core.enum import SurveyCadence, SurveyResponseStatus
from app.core.security import get_current_user
from app.db.database import get_db
from app.models import (
    DailyWorkLogModel,
    SurveyResponseModel,
    TeacherModel,
    UserModel,
)
from app.services.survey_service import response_dict
from app.services.workload_analytic_service import pseudo
from app.services.workload_service import calculate_workload


router = APIRouter(tags=["Workload analytics"])


def expected_surveys(start: date, end: date) -> dict[str, int]:
    """Будни и затронутые календарные недели и месяцы, включая границы."""
    if start > end:
        return {"daily": 0, "weekly": 0, "monthly": 0}
    days = (end - start).days + 1
    weeks, remainder = divmod(days, 7)
    return {
        "daily": weeks * 5 + sum(
            (start.weekday() + i) % 7 < 5 for i in range(remainder)
        ),
        "weekly": (start.weekday() + days - 1) // 7 + 1,
        "monthly": (end.year - start.year) * 12 + end.month - start.month + 1,
    }


def expected_for_periods(teacher, start, end):
    periods = [(date.fromisoformat(p["start"]), date.fromisoformat(p["end"]))
               for p in teacher.previous_periods]
    periods.append((teacher.started_on or teacher.created_at.date(), teacher.ended_on or end))
    result = {"daily": 0, "weekly": 0, "monthly": 0}
    last = None
    for first, final in periods:
        a, b = max(first, start), min(final, end)
        if a > b:
            continue
        counts = expected_surveys(a, b)
        if last:
            counts["weekly"] -= int(last.isocalendar()[:2] == a.isocalendar()[:2])
            counts["monthly"] -= int((last.year, last.month) == (a.year, a.month))
        for key in result:
            result[key] += counts[key]
        last = b
    return result


@router.get("/schools/{school_id}/survey-analytics/completion")
def completion(
    school_id: str,
    date_from: date,
    date_to: date,
    teacher_id: str | None = None,
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Рассчитывает число ожидаемых и подтверждённых опросов по периодичности."""

    require_school_access(db, user.id, school_id, SURVEY_ROLES)
    if date_from > date_to:
        raise HTTPException(status_code=422, detail="date_from позже date_to")
    teacher_id = get_teacher_id_filter(db, user.id, school_id) or teacher_id
    teacher_query = db.query(TeacherModel).filter_by(school_id=school_id).filter(
        TeacherModel.is_active.is_(True) | TeacherModel.ended_on.isnot(None)
    )
    if teacher_id:
        teacher_query = teacher_query.filter_by(id=teacher_id)
    teachers = teacher_query.all()
    items = []
    for teacher in teachers:
        calculation_date_from = date_from if teacher.started_on else max(date_from, teacher.created_at.date())
        counts = {cadence: 0 for cadence in SurveyCadence}
        rows = (
            db.query(SurveyResponseModel)
            .filter(
                SurveyResponseModel.teacher_id == teacher.id,
                SurveyResponseModel.status == SurveyResponseStatus.APPROVED,
                SurveyResponseModel.assessment_date.between(
                    calculation_date_from,
                    date_to,
                ),
            )
            .all()
        )
        for item in rows:
            counts[item.cadence] += 1
        completed = sum(counts.values())
        items.append(
            {
                "teacher_id": teacher.id,
                "teacher_key": pseudo(teacher.id),
                "completed": completed,
                "by_cadence": counts,
                "expected": expected_for_periods(teacher, date_from, date_to),
            }
        )
    return {"date_from": date_from, "date_to": date_to, "items": items}


@router.get("/schools/{school_id}/teachers/{teacher_id}/workload-and-wellbeing")
def workload_and_wellbeing(
    school_id: str,
    teacher_id: str,
    date_from: date,
    date_to: date,
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Объединяет по датам фактическую нагрузку и опросы преподавателя."""

    require_school_access(db, user.id, school_id, SURVEY_ROLES)
    if date_from > date_to:
        raise HTTPException(status_code=422, detail="date_from позже date_to")
    require_teacher_access(db, user.id, school_id, teacher_id)
    get_teacher_in_school(db, school_id, teacher_id)
    actual_logs = (
        db.query(DailyWorkLogModel)
        .options(selectinload(DailyWorkLogModel.entries))
        .filter(
            DailyWorkLogModel.teacher_id == teacher_id,
            DailyWorkLogModel.work_date.between(date_from, date_to),
        )
        .all()
    )
    responses = (
        db.query(SurveyResponseModel)
        .filter(
            SurveyResponseModel.teacher_id == teacher_id,
            SurveyResponseModel.assessment_date.between(date_from, date_to),
            SurveyResponseModel.status == SurveyResponseStatus.APPROVED,
        )
        .all()
    )
    by_date = {}
    for log in actual_logs:
        hours = calculate_workload(log.entries)
        by_date.setdefault(
            str(log.work_date),
            {"date": log.work_date, "workload": None, "surveys": []},
        )["workload"] = {
            "actual_total_hours": float(hours.total),
            "day_type": log.day_type,
            "at_school_hours": float(hours.at_school),
            "at_home_hours": float(hours.at_home),
            "other_hours": float(hours.other),
            "entries": [
                {
                    "work_type_id": entry.work_type_id,
                    "duration_hours": float(entry.duration_hours),
                    "location": entry.location,
                }
                for entry in log.entries
            ],
            "status": log.status,
            "source": "workload_daily_logs",
        }
    own_teacher = find_user_teacher_in_school(db, user.id, school_id)
    for item in responses:
        by_date.setdefault(
            str(item.assessment_date),
            {"date": item.assessment_date, "workload": None, "surveys": []},
        )["surveys"].append(
            response_dict(
                item, own_teacher is not None and own_teacher.id == item.teacher_id
            )
        )
    return [by_date[key] for key in sorted(by_date)]

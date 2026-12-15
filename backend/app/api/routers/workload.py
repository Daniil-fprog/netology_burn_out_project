from datetime import date, datetime, timezone

from fastapi import (
    APIRouter,
    Depends,
    Header,
    HTTPException,
    Query,
)
from sqlalchemy import String, case, cast, extract, func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.schemas import responses as out
from app.core.config import EXCLUDED_DAY_TYPES, HOURS_PER_DAY, WORKDAYS
from app.core.security import get_current_user
from app.core.access import (
    FACT_ROLES,
    get_teacher_in_school,
    require_school_access,
    require_own_teacher,
    require_current_period,
    get_teacher_id_filter,
)
from app.core.enum import AuditAction, AuditEntityType, DailyLogStatus, DayType, RoleCode
from app.db.database import get_db
from app.models.audit import AuditEventModel
from app.models.teacher import TeacherModel
from app.models.user import UserModel
from app.models.work_type import WorkTypeModel
from app.models.workload import (
    ActualWorkEntryModel,
    DailyWorkLogModel,
)
from app.schemas.workload import ActualPatch, DailyWorkLogCreate
from app.services.survey_service import current_local_date
from app.services.workload_service import daily_dict, total as entry_total
from app.services.workload_analytic_service import (
    comparison_dict, reference_hours,
)
from app.utils.pagination import paginate


router = APIRouter(tags=["Teacher workload"])


def _require_work_date(day: date):
    if day > current_local_date():
        raise HTTPException(422, "Нельзя записать нагрузку за будущую дату")


def _validate_entries(db, entries, *, status, day_type, replacing=True):
    if status == DailyLogStatus.COMPLETED and day_type == DayType.SCHOOL_DAY and not entries:
        raise HTTPException(422, "Добавьте хотя бы одну работу или поменяйте вид дня")
    ids = {entry.work_type_id for entry in entries}
    if not ids:
        return
    types = {w.id: w for w in db.query(WorkTypeModel).filter(WorkTypeModel.id.in_(ids))}
    for entry in entries:
        work_type = types.get(entry.work_type_id)
        if not work_type or (replacing and not work_type.is_active):
            raise HTTPException(422, "Неизвестный или архивный тип работы")
        if work_type.requires_comment and not (entry.comment or "").strip():
            raise HTTPException(422, f"Добавьте комментарий к работе «{work_type.name}»")


@router.get("/schools/{school_id}/workload/daily", response_model=out.JournalPage, response_model_exclude_unset=True)
def daily(
    school_id: str,
    teacher_id: str | None = None,
    date_from: date = Query(..., description="Дата отчёта или начало периода"),
    date_to: date | None = None,
    sort: str = "date_desc",
    page_no: int = Query(1, alias="page", ge=1),
    page_size: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Возвращает дневные записи и итоговый отчёт за выбранную дату или период."""

    require_school_access(db, user.id, school_id, FACT_ROLES)

    own_teacher_id = get_teacher_id_filter(db, user.id, school_id)

    teacher_id = own_teacher_id or teacher_id

    if teacher_id:
        get_teacher_in_school(db, school_id, teacher_id)

    if sort not in {"date_asc", "date_desc"}:
        raise HTTPException(status_code=422, detail="Недопустимая сортировка")

    report_date_to = date_to or date_from
    if date_from > report_date_to:
        raise HTTPException(status_code=422, detail="date_from позже date_to")

    log = DailyWorkLogModel
    query = db.query(log, TeacherModel).join(
        TeacherModel, TeacherModel.id == log.teacher_id
    ).filter(
        TeacherModel.school_id == school_id,
        log.work_date.between(date_from, report_date_to),
    )
    if teacher_id:
        query = query.filter(log.teacher_id == teacher_id)

    # Aggregate entries per log first so multiple entries count as one observed day.
    entry = ActualWorkEntryModel
    days = query.with_entities(
        log.id, log.work_date, log.status, log.day_type,
        func.coalesce(func.sum(entry.duration_hours), 0).label("hours"),
    ).outerjoin(entry, entry.daily_log_id == log.id).group_by(
        log.id, log.work_date, log.status, log.day_type
    ).subquery()
    # SQL dow starts on Sunday, Python weekday() starts on Monday.
    weekend = extract("dow", days.c.work_date).notin_([(day + 1) % 7 for day in WORKDAYS])
    completed = days.c.status == DailyLogStatus.COMPLETED
    reference_day = completed & ~weekend & days.c.day_type.notin_(EXCLUDED_DAY_TYPES)
    count, hours, weekend_hours, completed_days, completed_hours, reference_days = db.query(
        func.count(days.c.id),
        func.sum(days.c.hours),
        func.sum(case((weekend, days.c.hours), else_=0)),
        func.sum(case((completed, 1), else_=0)),
        func.sum(case((completed, days.c.hours), else_=0)),
        func.sum(case((reference_day, 1), else_=0)),
    ).one()

    def serialize(pair):
        record, teacher = pair
        row = daily_dict(teacher, record)
        row["comparison"] = (
            comparison_dict(entry_total(record.entries), reference_hours(record.work_date, record.day_type))
            if record.status == DailyLogStatus.COMPLETED else None
        )
        if own_teacher_id is None:
            row["actual"].pop("comment", None)
            for item in row["actual"]["entries"]:
                item.pop("comment", None)
        return row

    order = log.work_date.asc() if sort == "date_asc" else log.work_date.desc()
    query = query.options(
        selectinload(log.entries).joinedload(entry.work_type)
    ).order_by(order, log.id)
    return {
        **paginate(query, page_no, page_size, serialize, total=count),
        "date_from": date_from,
        "date_to": report_date_to,
        "reference_settings": {
            "hours_per_day": float(HOURS_PER_DAY),
            "excluded_day_types": EXCLUDED_DAY_TYPES,
        },
        "comparison": comparison_dict(completed_hours, HOURS_PER_DAY * reference_days)
        if completed_days else None,
        "summary": {
            "actual_hours": float(hours or 0),
            "weekend_hours": float(weekend_hours or 0),
            "observed_days": count,
            "completed_days": completed_days or 0,
        },
    }


@router.post("/schools/{school_id}/workload/daily", status_code=201, response_model=out.Journal)
def create_daily_log(
    school_id: str,
    data: DailyWorkLogCreate,
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Создаёт дневной журнал фактической нагрузки текущего преподавателя."""

    require_school_access(db, user.id, school_id, {RoleCode.TEACHER})
    teacher = require_own_teacher(db, user.id, school_id)

    _require_work_date(data.work_date)
    require_current_period(teacher, data.work_date)
    if data.teacher_id != teacher.id:
        raise HTTPException(
            status_code=403, detail="Можно создавать нагрузку только для себя"
        )

    if (
        db.query(DailyWorkLogModel)
        .filter_by(teacher_id=teacher.id, work_date=data.work_date)
        .first()
    ):
        raise HTTPException(status_code=409, detail="Запись за эту дату уже существует")

    _validate_entries(db, data.entries, status=data.status, day_type=data.day_type)

    log = DailyWorkLogModel(
        teacher_id=teacher.id,
        work_date=data.work_date,
        day_type=data.day_type,
        status=data.status,
        comment=data.comment,
        completed_at=(
            datetime.now(timezone.utc)
            if data.status == DailyLogStatus.COMPLETED
            else None
        ),
        completed_by=(
            user.id if data.status == DailyLogStatus.COMPLETED else None
        ),
    )
    db.add(log)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        if db.query(DailyWorkLogModel).filter_by(
            teacher_id=data.teacher_id, work_date=data.work_date
        ).first():
            raise HTTPException(status_code=409, detail="Запись за эту дату уже существует")
        raise

    for entry in data.entries:
        db.add(
            ActualWorkEntryModel(
                daily_log_id=log.id,
                created_by=user.id,
                updated_by=user.id,
                **entry.model_dump(),
            )
        )

    db.add(
        AuditEventModel(
            actor_id=user.id,
            action=AuditAction.CREATE,
            entity_type=AuditEntityType.WORKLOAD_DAILY_LOGS,
            entity_id=log.id,
            school_id=school_id,
            changes={"work_date": str(log.work_date), "entries": len(data.entries)},
        )
    )
    db.commit()
    db.refresh(log)

    return daily_dict(teacher, log)


@router.patch("/schools/{school_id}/workload/daily/{record_id}", response_model=out.Journal)
def patch_actual(
    school_id: str,
    record_id: str,
    data: ActualPatch,
    if_match: str | None = Header(default=None, alias="If-Match"),
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Изменяет собственный дневной журнал, его работы и состояние завершения."""

    require_school_access(db, user.id, school_id, {RoleCode.TEACHER})

    own_teacher = require_own_teacher(db, user.id, school_id)

    # в sqlite есть даты с микросекундами и без них, сохраняем исходную точность
    version = cast(DailyWorkLogModel.updated_at, String)
    record = (
        db.query(DailyWorkLogModel, version)
        .join(TeacherModel)
        .filter(
            DailyWorkLogModel.id == record_id,
            TeacherModel.school_id == school_id,
        )
        .first()
    )

    if not record or record[0].teacher_id != own_teacher.id:
        raise HTTPException(status_code=404, detail="Запись не найдена")

    log, stored_version = record
    _require_work_date(log.work_date)
    require_current_period(own_teacher, log.work_date)
    if if_match is not None and if_match.strip('"') != str(log.updated_at.timestamp()):
        raise HTTPException(status_code=409, detail="Запись изменилась")

    changes = data.model_dump(exclude_unset=True, exclude={"entries"})

    old = {key: str(getattr(log, key)) for key in changes}

    status = changes.get("status", log.status)
    completed = status == DailyLogStatus.COMPLETED
    if data.entries is not None or completed:
        _validate_entries(
            db, data.entries if data.entries is not None else log.entries,
            status=status, day_type=changes.get("day_type", log.day_type),
            replacing=data.entries is not None,
        )

    # проверяем версию и обновляем журнал до замены его работ
    now = datetime.now(timezone.utc)
    updated = db.query(DailyWorkLogModel).filter(
        DailyWorkLogModel.id == log.id, version == stored_version,
    ).update({
        **changes,
        "updated_at": now,
        "completed_at": now if completed else None,
        "completed_by": user.id if completed else None,
    }, synchronize_session=False)
    if not updated:
        raise HTTPException(status_code=409, detail="Запись изменилась")

    if data.entries is not None:
        db.query(ActualWorkEntryModel).filter_by(daily_log_id=log.id).delete(
            synchronize_session=False
        )

        for entry in data.entries:
            values = entry.model_dump()
            db.add(
                ActualWorkEntryModel(
                    daily_log_id=log.id,
                    created_by=user.id,
                    updated_by=user.id,
                    **values,
                )
            )

    db.add(
        AuditEventModel(
            actor_id=user.id,
            action=AuditAction.UPDATE,
            entity_type=AuditEntityType.WORKLOAD_DAILY_LOGS,
            entity_id=log.id,
            school_id=school_id,
            changes={"old": old, "fields": list(data.model_fields_set)},
        )
    )
    db.commit()

    db.refresh(log)
    return daily_dict(own_teacher, log)

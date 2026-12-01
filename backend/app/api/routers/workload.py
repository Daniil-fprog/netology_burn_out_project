from datetime import date, datetime, timezone

from fastapi import (
    APIRouter,
    Depends,
    Header,
    HTTPException,
    Query,
)
from sqlalchemy.orm import Session

from app.core.security import get_current_user
from app.core.access import (
    FACT_ROLES,
    get_teacher_in_school,
    require_school_access,
    require_own_teacher,
    get_teacher_id_filter,
)
from app.core.enum import AuditAction, AuditEntityType, DailyLogStatus, RoleCode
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
from app.services.workload_service import daily_dict
from app.utils.pagination import paginate


router = APIRouter(tags=["Teacher workload"])


@router.get("/schools/{school_id}/workload/daily")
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

    rows = daily_rows(
        db,
        school_id,
        teacher_id,
        date_from,
        report_date_to,
        own_teacher_id is not None,
    )

    rows.sort(key=lambda x: x["work_date"], reverse=sort == "date_desc")

    result = paginate(rows, page_no, page_size)
    result.update(
        {
            "date_from": date_from,
            "date_to": report_date_to,
            "summary": {
                "actual_hours": sum(row["actual"]["total_hours"] or 0 for row in rows),
                "weekend_hours": sum(
                    row["actual"]["total_hours"] or 0
                    for row in rows
                    if date.fromisoformat(row["work_date"]).weekday() >= 5
                ),
                "observed_days": len(rows),
                "completed_days": sum(
                    1
                    for row in rows
                    if row["actual"]["status"] == DailyLogStatus.COMPLETED
                ),
            },
        }
    )
    return result


@router.post("/schools/{school_id}/workload/daily", status_code=201)
def create_daily_log(
    school_id: str,
    data: DailyWorkLogCreate,
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Создаёт дневной журнал фактической нагрузки текущего преподавателя."""

    require_school_access(db, user.id, school_id, {RoleCode.TEACHER})
    teacher = require_own_teacher(db, user.id, school_id)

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

    work_type_ids = {entry.work_type_id for entry in data.entries}

    valid_ids = {
        item.id
        for item in db.query(WorkTypeModel).filter(
            WorkTypeModel.id.in_(work_type_ids or [""]),
            WorkTypeModel.is_active.is_(True),
        )
    }

    if work_type_ids != valid_ids:
        raise HTTPException(
            status_code=422, detail="Неизвестный или архивный тип работы"
        )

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
    db.flush()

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


@router.patch("/schools/{school_id}/workload/daily/{record_id}")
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

    log = (
        db.query(DailyWorkLogModel)
        .join(TeacherModel)
        .filter(
            DailyWorkLogModel.id == record_id,
            TeacherModel.school_id == school_id,
        )
        .first()
    )

    if not log or log.teacher_id != own_teacher.id:
        raise HTTPException(status_code=404, detail="Запись не найдена")

    if if_match and if_match.strip('"') != str(log.updated_at.timestamp()):
        raise HTTPException(status_code=409, detail="Запись изменилась")

    changes = data.model_dump(exclude_unset=True, exclude={"entries"})

    old = {key: str(getattr(log, key)) for key in changes}

    for key, value in changes.items():
        setattr(log, key, value)

    if data.entries is not None:
        work_type_ids = {entry.work_type_id for entry in data.entries}

        valid_ids = {
            item.id
            for item in db.query(WorkTypeModel).filter(
                WorkTypeModel.id.in_(work_type_ids or [""]),
                WorkTypeModel.is_active.is_(True),
            )
        }

        if work_type_ids != valid_ids:
            raise HTTPException(
                status_code=422, detail="Неизвестный или архивный тип работы"
            )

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

    if log.status == DailyLogStatus.COMPLETED:
        log.completed_at = datetime.now(timezone.utc)
        log.completed_by = user.id
    else:
        log.completed_at = None
        log.completed_by = None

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

    rows = daily_rows(db, school_id, log.teacher_id, log.work_date, log.work_date, True)

    return rows[0]


def daily_rows(
    db: Session,
    school_id: str,
    teacher_id: str | None,
    date_from: date | None,
    date_to: date | None,
    comments: bool,
) -> list[dict]:
    """Return actual workload rows using MVP tables only."""
    teachers_query = db.query(TeacherModel).filter_by(school_id=school_id)
    if teacher_id:
        teachers_query = teachers_query.filter_by(id=teacher_id)
    teachers_by_id = {item.id: item for item in teachers_query.all()}
    logs = db.query(DailyWorkLogModel).filter(
        DailyWorkLogModel.teacher_id.in_(teachers_by_id or [""])
    )
    if date_from:
        logs = logs.filter(DailyWorkLogModel.work_date >= date_from)
    if date_to:
        logs = logs.filter(DailyWorkLogModel.work_date <= date_to)
    rows = [daily_dict(teachers_by_id[log.teacher_id], log) for log in logs.all()]
    if not comments:
        for row in rows:
            row["actual"].pop("comment", None)
            for entry in row["actual"]["entries"]:
                entry.pop("comment", None)
    return rows

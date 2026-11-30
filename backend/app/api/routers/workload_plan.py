"""MVP 2 routes and helpers for planned workload and XLSX exchange."""

import hashlib
import io
from collections import defaultdict
from datetime import date
from decimal import Decimal

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    Header,
    HTTPException,
    Query,
    UploadFile,
)
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy.orm import Session

from app.core.access import (
    PLAN_MANAGER_ROLES,
    get_teacher_id_filter,
    get_teacher_in_school,
    require_school_access,
    require_teacher_access,
    user_role_codes,
)
from app.core.config import MAX_UPLOAD_BYTES, PRIVATE_UPLOAD_DIR
from app.core.security import get_current_user
from app.core.work_duration import to_teaching_hours
from app.core.workload_import_contract import (
    ACADEMIC_HOUR_FIELDS,
    ACTUAL_HEADERS,
    NORM_HEADERS,
    PLAN_HEADERS,
)
from app.db.database import get_db
from app.models.audit import AuditEventModel
from app.models.import_batch import ImportBatchModel
from app.models.teacher import TeacherModel
from app.models.user import UserModel
from app.models.workload import (
    DailyWorkLogModel,
    PlannedWorkItemModel,
    TeacherWorkloadNormModel,
    WorkloadPlanVersionModel,
)
from app.schemas.analytics import PlannedDashboardOut
from app.services.analytics_service import get_planned_dashboard
from app.services.workload_service import (
    daily_dict_mvp2,
    import_workbook,
    parse_workbook,
    validation_report,
)
from app.utils.pagination import paginate


# This router remains disconnected from app.api.v1 until MVP 2 is activated.
router = APIRouter(tags=["MVP 2: planned workload"])


def batch_dict(item: ImportBatchModel) -> dict:
    """Serialize an import batch for API responses."""

    return {
        "id": item.id,
        "school_id": item.school_id,
        "original_filename": item.original_filename,
        "sha256": item.sha256,
        "status": item.status,
        "mode": item.mode,
        "effective_from": item.effective_from,
        "rows_total": item.rows_total,
        "rows_created": item.rows_created,
        "rows_updated": item.rows_updated,
        "rows_skipped": item.rows_skipped,
        "validation_report": item.validation_report,
        "imported_at": item.imported_at,
    }


def daily_rows_mvp2(
    db: Session,
    school_id: str,
    teacher_id: str | None,
    date_from: date | None,
    date_to: date | None,
    comments: bool,
) -> list[dict]:
    """Return the future combined representation of planned and actual work."""

    teacher_query = db.query(TeacherModel).filter_by(school_id=school_id)
    if teacher_id:
        teacher_query = teacher_query.filter_by(id=teacher_id)
    teachers_by_id = {item.id: item for item in teacher_query.all()}
    plan_query = (
        db.query(PlannedWorkItemModel)
        .join(WorkloadPlanVersionModel)
        .filter(
            WorkloadPlanVersionModel.school_id == school_id,
            WorkloadPlanVersionModel.status == "published",
            PlannedWorkItemModel.teacher_id.in_(teachers_by_id or [""]),
        )
    )
    actual_query = db.query(DailyWorkLogModel).filter(
        DailyWorkLogModel.teacher_id.in_(teachers_by_id or [""])
    )
    if date_from:
        plan_query = plan_query.filter(PlannedWorkItemModel.work_date >= date_from)
        actual_query = actual_query.filter(DailyWorkLogModel.work_date >= date_from)
    if date_to:
        plan_query = plan_query.filter(PlannedWorkItemModel.work_date <= date_to)
        actual_query = actual_query.filter(DailyWorkLogModel.work_date <= date_to)
    keyed = defaultdict(
        lambda: {"plan_items": [], "plan_version": -1, "actual": None}
    )
    for item in plan_query.order_by(WorkloadPlanVersionModel.version).all():
        key = (item.teacher_id, item.work_date)
        version = item.plan_version.version
        if version > keyed[key]["plan_version"]:
            keyed[key]["plan_items"] = []
            keyed[key]["plan_version"] = version
        keyed[key]["plan_items"].append(item)
    for log in actual_query.all():
        keyed[(log.teacher_id, log.work_date)]["actual"] = log
    rows = []
    for (teacher_id_value, _), values in keyed.items():
        row = daily_dict_mvp2(
            teachers_by_id[teacher_id_value],
            values["plan_items"],
            values["actual"],
        )
        if row["actual"] and not comments:
            row["actual"].pop("comment", None)
        rows.append(row)
    return rows


def make_workbook(
    db: Session,
    school_id: str,
    teacher_id: str | None,
    date_from: date | None,
    date_to: date | None,
    include_data: bool = True,
    include_actual: bool = True,
):
    """Build a planned-workload workbook, optionally including actual work."""

    from openpyxl import Workbook

    workbook = Workbook()
    workbook.remove(workbook.active)
    sheets = [
        ("Учителя_нормы", NORM_HEADERS),
        ("План_дня", PLAN_HEADERS),
        ("Ежедневный_учет", ACTUAL_HEADERS),
    ]
    if not include_actual:
        sheets = sheets[:2]
    for name, mapping in sheets:
        worksheet = workbook.create_sheet(name)
        worksheet.append(["Шаблон нагрузки 1.0"])
        worksheet.append([])
        worksheet.append([])
        worksheet.append(list(mapping.keys()))
    if include_data:
        teachers_query = db.query(TeacherModel).filter_by(school_id=school_id)
        if teacher_id:
            teachers_query = teachers_query.filter_by(id=teacher_id)
        for teacher in teachers_query.all():
            norm = (
                db.query(TeacherWorkloadNormModel)
                .filter_by(teacher_id=teacher.id)
                .order_by(TeacherWorkloadNormModel.effective_from.desc())
                .first()
            )
            if norm:
                values = {
                    "external_id": teacher.external_id,
                    "subject": teacher.subject,
                    "contract_teaching_hours_per_week": norm.contract_teaching_hours_per_week,
                    "standard_teaching_hours_per_rate": norm.standard_teaching_hours_per_rate,
                    "comment": norm.comment,
                    "plan_source": norm.plan_source,
                }
                workbook["Учителя_нормы"].append(
                    [values.get(field) for field in NORM_HEADERS.values()]
                )
        rows = daily_rows_mvp2(
            db, school_id, teacher_id, date_from, date_to, True
        )
        workload_sources = [("План_дня", PLAN_HEADERS, "plan")]
        if include_actual:
            workload_sources.append(
                ("Ежедневный_учет", ACTUAL_HEADERS, "actual")
            )
        for name, mapping, section in workload_sources:
            for item in rows:
                if item[section] is None:
                    continue
                values = {
                    "external_id": item["external_teacher_id"],
                    "work_date": item["work_date"],
                    "day_type": item["day_type"],
                    **item[section],
                }
                row = []
                for field in mapping.values():
                    value = values.get(field)
                    if field in ACADEMIC_HOUR_FIELDS and value is not None:
                        value = to_teaching_hours(Decimal(value))
                    if isinstance(value, Decimal):
                        value = float(value)
                    if isinstance(value, str) and value.lstrip().startswith(
                        ("=", "+", "-", "@")
                    ):
                        value = "'" + value
                    row.append(value)
                workbook[name].append(row)
    output = io.BytesIO()
    workbook.save(output)
    output.seek(0)
    return output


async def read_xlsx(file: UploadFile) -> bytes:
    """Read a bounded XLSX upload after validating its name and signature."""

    if not file.filename or not file.filename.lower().endswith(".xlsx"):
        raise HTTPException(status_code=422, detail="Допустим только .xlsx")
    data = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Файл слишком большой")
    if not data.startswith(b"PK"):
        raise HTTPException(status_code=400, detail="Файл не является XLSX")
    return data


@router.get("/dashboard/planned", response_model=PlannedDashboardOut)
def planned_dashboard(
    school_id: str,
    date_from: date,
    date_to: date,
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Возвращает сводную аналитику плановой нагрузки будущего MVP 2."""

    require_school_access(db, user.id, school_id, PLAN_MANAGER_ROLES)
    try:
        return get_planned_dashboard(db, {school_id}, date_from, date_to)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/schools/{school_id}/workload/imports/validate")
async def validate_import(
    school_id: str,
    file: UploadFile = File(...),
    effective_from: date = Form(...),
    mode: str = Form("insert_only"),
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Проверяет XLSX плановой нагрузки без сохранения данных."""

    require_school_access(db, user.id, school_id, PLAN_MANAGER_ROLES)
    if mode not in {"insert_only", "upsert"}:
        raise HTTPException(
            status_code=422, detail="replace_period ещё не поддерживается"
        )
    content = await read_xlsx(file)
    return validation_report(
        db, school_id, parse_workbook(content), mode, effective_from
    )


@router.post("/schools/{school_id}/workload/imports", status_code=201)
async def create_import(
    school_id: str,
    file: UploadFile = File(...),
    effective_from: date = Form(...),
    mode: str = Form("insert_only"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Сохраняет XLSX и импортирует нормы и плановую нагрузку."""

    require_school_access(db, user.id, school_id, PLAN_MANAGER_ROLES)
    if mode not in {"insert_only", "upsert"}:
        raise HTTPException(
            status_code=422, detail="replace_period ещё не поддерживается"
        )
    content = await read_xlsx(file)
    PRIVATE_UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256(content).hexdigest()
    path = PRIVATE_UPLOAD_DIR / f"{school_id}_{digest}.xlsx"
    path.write_bytes(content)
    try:
        item = import_workbook(
            db,
            school_id,
            content,
            file.filename or "upload.xlsx",
            mode,
            effective_from,
            user.id,
            path.name,
        )
    except Exception:
        db.rollback()
        if (
            not db.query(ImportBatchModel)
            .filter_by(school_id=school_id, sha256=digest)
            .first()
            and path.exists()
        ):
            path.unlink()
        raise
    return batch_dict(item)


@router.get("/schools/{school_id}/workload/imports")
def list_imports(
    school_id: str,
    page_no: int = Query(1, alias="page", ge=1),
    page_size: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Возвращает историю импортов плановой нагрузки школы."""

    require_school_access(db, user.id, school_id, PLAN_MANAGER_ROLES)
    rows = (
        db.query(ImportBatchModel)
        .filter_by(school_id=school_id)
        .order_by(ImportBatchModel.created_at.desc())
        .all()
    )
    return paginate([batch_dict(item) for item in rows], page_no, page_size)


@router.get("/schools/{school_id}/workload/imports/{import_id}")
def get_import(
    school_id: str,
    import_id: str,
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Возвращает сведения и отчёт валидации выбранного импорта."""

    require_school_access(db, user.id, school_id, PLAN_MANAGER_ROLES)
    item = (
        db.query(ImportBatchModel).filter_by(id=import_id, school_id=school_id).first()
    )
    if not item:
        raise HTTPException(status_code=404, detail="Импорт не найден")
    return batch_dict(item)


@router.get("/schools/{school_id}/workload/imports/{import_id}/file")
def download_import(
    school_id: str,
    import_id: str,
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Скачивает исходный XLSX выбранного импорта."""

    require_school_access(db, user.id, school_id, PLAN_MANAGER_ROLES)
    item = (
        db.query(ImportBatchModel).filter_by(id=import_id, school_id=school_id).first()
    )
    if not item or not item.stored_file_key:
        raise HTTPException(status_code=404, detail="Файл не найден")
    path = (PRIVATE_UPLOAD_DIR / item.stored_file_key).resolve()
    if path.parent != PRIVATE_UPLOAD_DIR.resolve() or not path.exists():
        raise HTTPException(status_code=404, detail="Файл не найден")
    return FileResponse(
        path,
        filename=item.original_filename,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


@router.get("/schools/{school_id}/teachers/{teacher_id}/norms")
def norms(
    school_id: str,
    teacher_id: str,
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Возвращает историю нормативов преподавателя."""

    require_school_access(db, user.id, school_id, PLAN_MANAGER_ROLES | {"teacher"})
    require_teacher_access(db, user.id, school_id, teacher_id)
    get_teacher_in_school(db, school_id, teacher_id)
    return [
        {
            "id": norm.id,
            "effective_from": norm.effective_from,
            "effective_to": norm.effective_to,
            "contract_teaching_hours_per_week": float(
                norm.contract_teaching_hours_per_week
            ),
            "standard_teaching_hours_per_rate": float(
                norm.standard_teaching_hours_per_rate
            ),
            "rate_fraction": float(
                norm.contract_teaching_hours_per_week
                / norm.standard_teaching_hours_per_rate
            ),
            "comment": norm.comment,
            "plan_source": norm.plan_source,
        }
        for norm in db.query(TeacherWorkloadNormModel)
        .filter_by(teacher_id=teacher_id)
        .order_by(TeacherWorkloadNormModel.effective_from.desc())
    ]


@router.get("/schools/{school_id}/workload/exports")
def export_workload(
    school_id: str,
    date_from: date | None = None,
    date_to: date | None = None,
    teacher_id: str | None = None,
    report: str = "full",
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Выгружает разрешённые данные нагрузки в XLSX."""

    require_school_access(db, user.id, school_id, PLAN_MANAGER_ROLES | {"teacher"})
    teacher_id = get_teacher_id_filter(db, user.id, school_id) or teacher_id
    roles = user_role_codes(db, user.id)
    include_actual = not roles.isdisjoint({"teacher", "head", "group_head"})
    output = make_workbook(
        db, school_id, teacher_id, date_from, date_to, include_actual=include_actual
    )
    db.add(
        AuditEventModel(
            actor_id=user.id,
            action="export",
            entity_type="workload",
            school_id=school_id,
            purpose=report,
            changes={"date_from": str(date_from), "date_to": str(date_to)},
        )
    )
    db.commit()
    return StreamingResponse(
        output,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": (
                f'attachment; filename="teacher_workload_{date.today():%Y%m%d}.xlsx"'
            )
        },
    )


@router.get("/schools/{school_id}/workload/template")
def workload_template(
    school_id: str,
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Возвращает пустой XLSX-шаблон плановой нагрузки."""

    require_school_access(db, user.id, school_id, PLAN_MANAGER_ROLES)
    return StreamingResponse(
        make_workbook(db, school_id, None, None, None, False),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": (
                'attachment; filename="teacher_workload_template_1.0.xlsx"'
            )
        },
    )

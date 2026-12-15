import csv
import io
import json
import re
from urllib.parse import quote
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session, selectinload

from app.schemas import responses as out
from app.core.config import APP_TIMEZONE
from app.core.enum import (
    AuditAction,
    AuditEntityType,
    RoleCode,
    SurveyCadence,
    SurveyExportPurpose,
    SurveyResponseStatus,
    SurveyTemplateStatus,
)
from app.core.security import get_current_user
from app.core.access import (
    SURVEY_ROLES,
    require_own_teacher,
    require_current_period,
    require_school_access,
    require_teacher_access,
    find_user_teacher_in_school,
    get_teacher_id_filter,
    get_teacher_in_school,
    user_role_codes,
)
from app.db.database import get_db
from app.models.audit import AuditEventModel
from app.models.organization import SchoolModel
from app.models.survey import (
    SurveyAnswerModel,
    SurveyQuestionModel,
    SurveyResponseModel,
    SurveyTemplateModel,
)
from app.models.user import UserModel
from app.schemas.survey import (
    SurveyCorrectionRequest,
    SurveyResponseRequest,
    SurveyStatusUpdate,
)
from app.services.survey_service import (
    get_response,
    get_template,
    response_dict,
    seed_surveys,
    validate_answers,
    calculate_survey_period,
    current_local_date,
    require_survey_open,
    survey_open,
)
from app.services.text_analysis_service import (
    create_text_analysis_task,
    enqueue_text_analysis,
)
from app.services.survey_report import answer_table, build_report
from app.services.workload_analytic_service import pseudo, safe_cell
from app.utils.pagination import paginate


router = APIRouter(tags=["Teacher surveys"])


@router.get("/schools/{school_id}/surveys", response_model=list[out.SurveyInfo], response_model_exclude_unset=True)
def list_surveys(
    school_id: str,
    catalog: bool = False,
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Возвращает доступные шаблоны с учётом роли пользователя."""

    require_school_access(db, user.id, school_id, SURVEY_ROLES)
    roles = user_role_codes(db, user.id)
    is_system_admin = RoleCode.SYSTEM_ADMIN in roles
    today = current_local_date()
    scheduled = not catalog and RoleCode.TEACHER in roles and not is_system_admin
    midnight = datetime.combine(today + timedelta(days=1), datetime.min.time(), ZoneInfo(APP_TIMEZONE))
    # Ранее импортированные шаблоны с неизвестным расписанием не должны ломать список.
    query = db.query(SurveyTemplateModel).filter(
        SurveyTemplateModel.cadence.in_(list(SurveyCadence))
    )
    if not is_system_admin:
        query = query.filter_by(
            status=SurveyTemplateStatus.PUBLISHED,
            is_current=True,
        )
    rows = query.order_by(
        SurveyTemplateModel.code,
        SurveyTemplateModel.version,
    ).all()
    return [
        {
            "code": x.code,
            "version": x.version,
            "title": x.title,
            "cadence": x.cadence,
            "estimated_minutes": x.estimated_minutes,
            "status": x.status,
            "is_current": x.is_current,
            **({"available_on": today, "available_until": midnight} if scheduled else {}),
        }
        for x in rows
        if not scheduled or survey_open(x.cadence, today)
    ]


@router.get("/schools/{school_id}/surveys/{code}", response_model=out.Template, response_model_exclude_unset=True)
def survey(
    school_id: str,
    code: str,
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Возвращает текущую опубликованную версию шаблона."""

    require_school_access(db, user.id, school_id, SURVEY_ROLES)
    return get_template(db, code).definition_jsonb


@router.get("/schools/{school_id}/surveys/{code}/versions/{version}", response_model=out.Template, response_model_exclude_unset=True)
def survey_version(
    school_id: str,
    code: str,
    version: str,
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Возвращает конкретную версию шаблона с учётом роли пользователя."""

    require_school_access(db, user.id, school_id, SURVEY_ROLES)
    is_system_admin = RoleCode.SYSTEM_ADMIN in user_role_codes(db, user.id)
    return get_template(
        db,
        code,
        version,
        include_all_statuses=is_system_admin,
    ).definition_jsonb


@router.post("/schools/{school_id}/surveys/templates/import", response_model=out.ImportResult, response_model_exclude_unset=True)
async def import_templates(
    school_id: str,
    file: UploadFile = File(...),
    dry_run: bool = Query(True),
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Проверяет JSON-каталог опросов или импортирует его новые версии и вопросы."""

    require_school_access(db, user.id, school_id, {RoleCode.SYSTEM_ADMIN})
    raw = await file.read(2_000_001)
    if len(raw) > 2_000_000:
        raise HTTPException(413, "Размер каталога превышает 2 МБ")
    try:
        catalog = json.loads(raw.decode("utf-8"))
    except (ValueError, RecursionError) as exc:
        raise HTTPException(status_code=400, detail=f"Неверный JSON: {exc}") from exc
    if not isinstance(catalog, dict):
        raise HTTPException(422, "Ожидается объект с массивом surveys")
    return seed_surveys(db, catalog, dry_run=dry_run)


@router.post("/schools/{school_id}/survey-responses", status_code=201, response_model=out.SavedResponse)
def create_response(
    school_id: str,
    data: SurveyResponseRequest,
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Одним запросом создаёт черновик прохождения и сохраняет все его ответы."""

    require_school_access(db, user.id, school_id, {RoleCode.TEACHER})
    teacher = require_own_teacher(db, user.id, school_id)
    teacher_id = teacher.id
    template = get_template(db, data.survey_code, data.survey_version)
    assessment_date = current_local_date()
    require_survey_open(template.cadence, assessment_date)
    require_current_period(teacher, assessment_date)
    period_start, period_end = calculate_survey_period(
        template.cadence,
        assessment_date,
    )
    conflict = (
        db.query(SurveyResponseModel)
        .filter_by(
            teacher_id=teacher_id,
            cadence=template.cadence,
            period_start=period_start,
            period_end=period_end,
        )
        .filter(
            SurveyResponseModel.status.in_(
                [SurveyResponseStatus.DRAFT, SurveyResponseStatus.APPROVED]
            )
        )
        .first()
    )
    if conflict:
        raise HTTPException(
            status_code=409, detail="Активный ответ на этот период уже существует"
        )
    questions = (
        db.query(SurveyQuestionModel)
        .filter_by(template_id=template.id)
        .order_by(SurveyQuestionModel.position)
        .all()
    )
    values = validate_answers(questions, data.answers, True)
    consented_at = datetime.now(timezone.utc)
    item = SurveyResponseModel(
        school_id=school_id,
        teacher_id=teacher_id,
        template_id=template.id,
        cadence=template.cadence,
        assessment_date=assessment_date,
        period_start=period_start,
        period_end=period_end,
        comment_reference_date=assessment_date,
        status=SurveyResponseStatus.DRAFT,
        source=data.source,
        consent_given=True,
        consented_at=consented_at,
        approved_at=None,
    )
    db.add(item)
    db.flush()
    analysis_ids = []
    for question, value in values.items():
        answer = SurveyAnswerModel(
            response_id=item.id,
            question_id=question.id,
            value_jsonb=value,
            question=question,
        )
        db.add(answer)
        db.flush()
        analysis = create_text_analysis_task(db, item, answer)
        if analysis is not None:
            analysis_ids.append(analysis.id)
    db.commit()
    for analysis_id in analysis_ids:
        enqueue_text_analysis(analysis_id)
    db.refresh(item)
    return {**response_dict(item, True), "answers_saved": len(values)}

@router.post("/schools/{school_id}/survey-responses/{response_id}/approve", response_model=out.Response)
def approve_response(
    school_id: str,
    response_id: str,
    data: SurveyStatusUpdate,
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Меняет статус на approved для владельца или на deactivated для администратора."""

    if data.status == SurveyResponseStatus.APPROVED:
        require_school_access(db, user.id, school_id, {RoleCode.TEACHER})
        own_teacher = require_own_teacher(db, user.id, school_id)
        item = get_response(db, school_id, response_id, lock=True)
        if item.teacher_id != own_teacher.id:
            raise HTTPException(status_code=404, detail="Ответ не найден")
        require_survey_open(item.cadence, current_local_date(), item.period_start)
        require_current_period(own_teacher, item.assessment_date)
        if item.status != SurveyResponseStatus.DRAFT:
            raise HTTPException(
                status_code=409,
                detail="Подтвердить можно только черновик",
            )
        if item.consent_given is not True:
            raise HTTPException(
                status_code=409,
                detail="Нельзя отправить анкету без согласия на обработку ответов.",
            )
        item.status = SurveyResponseStatus.APPROVED
        item.approved_at = datetime.now(timezone.utc)
        action = AuditAction.APPROVE
    else:
        require_school_access(db, user.id, school_id, {RoleCode.SYSTEM_ADMIN})
        item = get_response(db, school_id, response_id, lock=True)
        own_teacher = find_user_teacher_in_school(db, user.id, school_id)
        if item.status == SurveyResponseStatus.WITHDRAWN:
            raise HTTPException(409, "Анкета уже отозвана")
        if item.status == SurveyResponseStatus.DEACTIVATED:
            return response_dict(item, own_teacher is not None and own_teacher.id == item.teacher_id)
        item.status = SurveyResponseStatus.DEACTIVATED
        action = AuditAction.DEACTIVATE

    db.add(
        AuditEventModel(
            actor_id=user.id,
            action=action,
            entity_type=AuditEntityType.SURVEY_RESPONSE,
            entity_id=item.id,
            school_id=school_id,
            changes={"status": data.status},
        )
    )
    db.commit()
    db.refresh(item)
    return response_dict(item, own_teacher is not None and own_teacher.id == item.teacher_id)


@router.post("/schools/{school_id}/survey-responses/{response_id}/corrections", response_model=out.Response)
def correct_response(
    school_id: str,
    response_id: str,
    data: SurveyCorrectionRequest,
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Изменяет ответы непринятого опроса и фиксирует изменение в аудите."""

    require_school_access(db, user.id, school_id, {RoleCode.TEACHER})
    own_teacher = require_own_teacher(db, user.id, school_id)
    item = get_response(db, school_id, response_id, lock=True)
    if item.teacher_id != own_teacher.id:
        raise HTTPException(status_code=404, detail="Ответ не найден")
    require_survey_open(item.cadence, current_local_date(), item.period_start)
    require_current_period(own_teacher, item.assessment_date)
    if item.status != SurveyResponseStatus.DRAFT:
        raise HTTPException(
            status_code=409,
            detail="Исправлять можно только черновик опроса",
        )
    questions = (
        db.query(SurveyQuestionModel).filter_by(template_id=item.template_id).all()
    )
    current = {a.question.code: a.value_jsonb for a in item.answers}
    merged = {**current, **data.answers}
    values = validate_answers(questions, merged, True)
    db.add(
        AuditEventModel(
            actor_id=user.id,
            action=AuditAction.CORRECT,
            entity_type=AuditEntityType.SURVEY_RESPONSE,
            entity_id=item.id,
            school_id=school_id,
            changes={
                "description": data.description,
                "answer_codes": sorted(data.answers),
            },
        )
    )
    by_q = {a.question_id: a for a in item.answers}
    analysis_ids = []
    for q, value in values.items():
        if q.id in by_q:
            answer = by_q[q.id]
            answer.value_jsonb = value
        else:
            answer = SurveyAnswerModel(
                response_id=item.id,
                question_id=q.id,
                value_jsonb=value,
                question=q,
            )
            db.add(answer)
        if q.code in data.answers:
            db.flush()
            analysis = create_text_analysis_task(db, item, answer)
            if analysis is not None:
                analysis_ids.append(analysis.id)
    item.lock_version += 1
    db.commit()
    for analysis_id in analysis_ids:
        enqueue_text_analysis(analysis_id)
    db.refresh(item)
    return response_dict(item, True)


@router.get("/schools/{school_id}/survey-responses", response_model=out.Page[out.Response])
def responses(
    school_id: str,
    teacher_id: str | None = None,
    survey_code: str | None = None,
    status: SurveyResponseStatus | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=100),
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Возвращает доступные ответы с фильтрами по педагогу, опросу, статусу и датам."""

    require_school_access(db, user.id, school_id, SURVEY_ROLES)
    if date_from is not None and date_to is not None and date_from > date_to:
        raise HTTPException(status_code=422, detail="date_from позже date_to")
    q = db.query(SurveyResponseModel).filter_by(school_id=school_id)
    own_teacher_id = get_teacher_id_filter(db, user.id, school_id)
    teacher_id = own_teacher_id or teacher_id
    if teacher_id:
        q = q.filter_by(teacher_id=teacher_id)
    if survey_code:
        q = q.join(SurveyTemplateModel).filter(SurveyTemplateModel.code == survey_code)
    if status:
        q = q.filter(SurveyResponseModel.status == status)
    if date_from:
        q = q.filter(SurveyResponseModel.assessment_date >= date_from)
    if date_to:
        q = q.filter(SurveyResponseModel.assessment_date <= date_to)
    own = find_user_teacher_in_school(db, user.id, school_id)
    return paginate(
        q.order_by(SurveyResponseModel.assessment_date.desc(), SurveyResponseModel.id),
        page,
        page_size,
        lambda item: response_dict(item, own is not None and own.id == item.teacher_id),
    )


@router.get("/schools/{school_id}/survey-responses/{response_id}", response_model=out.Response)
def response(
    school_id: str,
    response_id: str,
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Возвращает один доступный ответ; исходный текст видит только его автор."""

    require_school_access(db, user.id, school_id, SURVEY_ROLES)
    item = get_response(db, school_id, response_id)
    require_teacher_access(db, user.id, school_id, item.teacher_id)
    own_teacher = find_user_teacher_in_school(db, user.id, school_id)
    return response_dict(
        item, own_teacher is not None and own_teacher.id == item.teacher_id
    )


@router.get("/schools/{school_id}/surveys/exports", responses=out.EXPORT_RESPONSES)
def export_surveys(
    school_id: str,
    format: str = Query("xlsx", pattern="^(xlsx|csv|json)$"),
    layout: str | None = Query(None, pattern="^(report|raw)$"),
    date_from: date | None = None,
    date_to: date | None = None,
    teacher_id: str | None = None,
    survey_code: str | None = None,
    status: SurveyResponseStatus | None = None,
    db: Session = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    """Выгружает псевдонимизированные ответы и встроенное согласие в JSON, CSV или XLSX."""

    require_school_access(
        db,
        user.id,
        school_id,
        {RoleCode.HEAD, RoleCode.GROUP_HEAD},
    )
    if date_from is not None and date_to is not None and date_from > date_to:
        raise HTTPException(status_code=422, detail="date_from позже date_to")
    q = db.query(SurveyResponseModel).filter_by(
        school_id=school_id,
        consent_revoked_at=None,
        status=status or SurveyResponseStatus.APPROVED,
    )
    if teacher_id is not None:
        get_teacher_in_school(db, school_id, teacher_id)
        q = q.filter(SurveyResponseModel.teacher_id == teacher_id)
    if survey_code is not None:
        q = q.join(SurveyTemplateModel).filter(SurveyTemplateModel.code == survey_code)
    if date_from:
        q = q.filter(SurveyResponseModel.assessment_date >= date_from)
    if date_to:
        q = q.filter(SurveyResponseModel.assessment_date <= date_to)
    responses = q.options(
        selectinload(SurveyResponseModel.answers).joinedload(SurveyAnswerModel.question),
        selectinload(SurveyResponseModel.template),
    ).order_by(SurveyResponseModel.assessment_date, SurveyResponseModel.id).all()
    report = layout == "report" or (layout is None and format == "csv")
    if format == "xlsx":
        school = db.get(SchoolModel, school_id)
        name = re.sub(r'[\\/:*?"<>|\s\x00-\x1f]+', "_", school.name.strip())
        start = date_from.strftime("%d.%m.%Y") if date_from else "с_начала"
        end = date_to.strftime("%d.%m.%Y") if date_to else "по_настоящее_время"
        filename = f"Отчет_{name}_{start}_{end}.xlsx"
        output = build_report(
            db, school_id, date_from, date_to, responses,
            teacher_id=teacher_id, survey_code=survey_code, status=status,
        )
    elif report:
        columns, rows = answer_table(responses)
    else:
        rows = []
        for item in responses:
            data = response_dict(item, False)
            rows.append(
                {
                    "response_id": item.id,
                    "teacher_key": pseudo(item.teacher_id),
                    "survey_code": item.template.code,
                    "survey_version": item.template.version,
                    "assessment_date": str(item.assessment_date),
                    "period_start": str(item.period_start),
                    "period_end": str(item.period_end),
                    "consent_given": item.consent_given,
                    "consented_at": item.consented_at.isoformat()
                    if item.consented_at
                    else None,
                    **{k: safe_cell(v) for k, v in data["answers"].items()},
                    "status": item.status,
                }
            )
    db.add(
        AuditEventModel(
            actor_id=user.id,
            action=AuditAction.EXPORT,
            entity_type=AuditEntityType.SURVEYS,
            school_id=school_id,
            purpose=SurveyExportPurpose.RESPONSES,
            changes={
                "format": format, "rows": len(responses), "teacher_id": teacher_id,
                "survey_code": survey_code, "status": status or SurveyResponseStatus.APPROVED,
            },
        )
    )
    db.commit()
    if format == "xlsx":
        return StreamingResponse(
            output,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}"},
        )
    if not report:
        columns = (
            sorted({k for row in rows for k in row})
            if rows
            else [
                "response_id",
                "status",
                "teacher_key",
                "survey_code",
                "survey_version",
                "assessment_date",
                "period_start",
                "period_end",
                "consent_given",
                "consented_at",
            ]
        )
    if format == "json":
        return StreamingResponse(
            io.BytesIO(json.dumps(rows, ensure_ascii=False, indent=2 if report else None).encode()),
            media_type="application/json",
            headers={
                "Content-Disposition": 'attachment; filename="survey_responses.json"'
            },
        )
    if format == "csv":
        output = io.StringIO()
        writer = csv.writer(output, delimiter=";" if report else ",")
        writer.writerow([safe_cell(name) for name in columns])
        writer.writerows([safe_cell(row.get(name)) for name in columns] for row in rows)
        return StreamingResponse(
            iter([output.getvalue().encode("utf-8-sig")]),
            media_type="text/csv",
            headers={
                "Content-Disposition": 'attachment; filename="survey_responses.csv"'
            },
        )


# Starlette resolves equal-method routes in declaration order. Static endpoints
# such as /surveys/exports must precede the /surveys/{code} catalog route.
router.routes.sort(key=lambda route: route.path.count("{"))


def _withdraw(db, user, school_id, response_id, *, revoke):
    require_school_access(db, user.id, school_id, {RoleCode.TEACHER})
    teacher = find_user_teacher_in_school(db, user.id, school_id)
    item = get_response(db, school_id, response_id, lock=True)
    if not teacher or item.teacher_id != teacher.id:
        raise HTTPException(404, "Ответ не найден")
    now = datetime.now(timezone.utc)
    if revoke:
        if item.consent_revoked_at:
            return response_dict(item, True)
        if not item.consent_given:
            raise HTTPException(409, "Согласие не предоставлено")
        item.consent_given = False
        item.consent_revoked_at = now
    elif item.status == SurveyResponseStatus.WITHDRAWN:
        return response_dict(item, True)
    elif item.status != SurveyResponseStatus.APPROVED:
        raise HTTPException(409, "Отозвать можно только отправленную анкету")
    item.status = SurveyResponseStatus.WITHDRAWN
    item.withdrawn_at = item.withdrawn_at or now
    for analysis in item.analyses:
        analysis.stale = True
    db.add(AuditEventModel(
        actor_id=user.id, action=AuditAction.REVOKE, entity_type=AuditEntityType.SURVEY_RESPONSE,
        entity_id=item.id, school_id=school_id, purpose="revoke_consent" if revoke else "withdraw",
        changes={"status": item.status, "consent_given": item.consent_given},
    ))
    db.commit()
    return response_dict(item, True)


@router.post("/schools/{school_id}/survey-responses/{response_id}/withdraw", response_model=out.Response)
def withdraw_response(school_id: str, response_id: str, db: Session = Depends(get_db),
                      user: UserModel = Depends(get_current_user)):
    return _withdraw(db, user, school_id, response_id, revoke=False)


@router.post("/schools/{school_id}/survey-responses/{response_id}/revoke-consent", response_model=out.Response)
def revoke_consent(school_id: str, response_id: str, db: Session = Depends(get_db),
                   user: UserModel = Depends(get_current_user)):
    return _withdraw(db, user, school_id, response_id, revoke=True)

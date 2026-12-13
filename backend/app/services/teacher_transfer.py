"""One transaction for a change of workplace, including returns to a former school."""

from datetime import timedelta

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.access import MANAGER_ROLES, user_role_codes
from app.core.enum import AuditAction, AuditEntityType, RoleCode
from app.models import (
    AuditEventModel, DailyWorkLogModel, SurveyResponseModel, TeacherModel, UserSchoolAccessModel,
)
from app.schemas.teacher import TeacherTransfer
from app.services.survey_service import current_local_date


def transfer_teacher(db: Session, school_id: str, teacher_id: str, data: TeacherTransfer, actor_id: int):
    day = data.transfer_date
    if school_id == data.school_id or day > current_local_date():
        raise HTTPException(422, "Выберите другую школу и дату не позднее сегодняшней")
    source = db.query(TeacherModel).filter_by(
        id=teacher_id, school_id=school_id
    ).with_for_update().first()
    if not source:
        raise HTTPException(404, "Педагог не найден в этой школе")
    if not source.is_active or source.user_id is None:
        raise HTTPException(409, "Нужен активный профиль с учётной записью")
    uid = source.user_id
    roles = user_role_codes(db, uid)
    if RoleCode.TEACHER not in roles:
        raise HTTPException(409, "Сначала назначьте пользователю роль преподавателя")
    if source.started_on and day <= source.started_on:
        raise HTTPException(409, "Дата перевода должна быть позже начала текущего периода работы")

    target = db.query(TeacherModel).filter_by(school_id=data.school_id, user_id=uid).first()
    if target and (not target.ended_on or target.ended_on >= day):
        raise HTTPException(409, "Нельзя возобновить профиль на выбранную дату")
    duplicate = db.query(TeacherModel).filter_by(
        school_id=data.school_id, external_id=data.external_id
    ).first()
    if duplicate and duplicate != target:
        raise HTTPException(409, "Этот код уже занят в новой школе")

    # A same-day transfer freezes records already entered today in the source school.
    bounds = []
    for model, column in ((DailyWorkLogModel, DailyWorkLogModel.work_date),
                          (SurveyResponseModel, SurveyResponseModel.assessment_date)):
        bounds.extend(db.query(func.min(column), func.max(column)).filter(model.teacher_id == source.id).one())
    dates = [d for d in bounds if d]
    if dates and max(dates) > day:
        raise HTTPException(409, "В прежней школе есть записи позже даты перевода")
    start = source.started_on or min([source.created_at.date(), *dates])
    if day < start:
        raise HTTPException(422, "Дата перевода раньше начала работы в школе")

    links = db.query(UserSchoolAccessModel).filter_by(user_id=uid)
    if not links.filter_by(school_id=school_id).first():
        raise HTTPException(409, "Сначала восстановите доступ к исходной школе для просмотра истории")
    grant = not links.filter_by(school_id=data.school_id).first()
    if grant and not roles.isdisjoint(MANAGER_ROLES) and RoleCode.SYSTEM_ADMIN not in roles:
        raise HTTPException(409, "У пользователя есть права руководителя. Сначала отдельно выдайте доступ к новой школе")

    try:
        source.started_on = start
        source.ended_on = day if day in dates or day == start else day - timedelta(days=1)
        source.is_active = False
        db.flush()
        if target:
            target.previous_periods = [*target.previous_periods, {
                "start": target.started_on.isoformat(), "end": target.ended_on.isoformat(),
                "subject": target.subject, "external_id": target.external_id,
            }]
        else:
            target = TeacherModel(school_id=data.school_id, user_id=uid)
            db.add(target)
        target.external_id = data.external_id
        target.full_name = source.full_name
        target.subject = data.subject
        target.started_on = day
        target.ended_on = None
        target.is_active = True
        if grant:
            member = UserSchoolAccessModel(user_id=uid, school_id=data.school_id)
            db.add(member)
        db.flush()
        if grant:
            db.add(AuditEventModel(
                actor_id=actor_id, action=AuditAction.GRANT, entity_type=AuditEntityType.USER_SCHOOL_ACCESS,
                school_id=data.school_id, entity_id=member.id, changes={"user_id": uid},
            ))
        db.add(AuditEventModel(
            actor_id=actor_id, action=AuditAction.UPDATE, entity_type=AuditEntityType.TEACHER,
            entity_id=source.id, school_id=school_id, purpose="transfer",
            changes={"user_id": uid, "destination": data.school_id, "teacher_id": target.id,
                     "transfer_date": day.isoformat(), "external_id": target.external_id, "subject": target.subject},
        ))
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "Профиль или доступ изменился. Обновите список педагогов") from exc
    return {"id": target.id, "school_id": target.school_id, "started_on": target.started_on}

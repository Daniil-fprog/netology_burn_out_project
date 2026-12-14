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
from app.schemas.teacher import TeacherArchive, TeacherRestore, TeacherTransfer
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
    dates = _record_dates(db, source)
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
            _remember_period(target)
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


def _record_dates(db, source):
    bounds = []
    for model, column in ((DailyWorkLogModel, DailyWorkLogModel.work_date),
                          (SurveyResponseModel, SurveyResponseModel.assessment_date)):
        bounds.extend(db.query(func.min(column), func.max(column)).filter(model.teacher_id == source.id).one())
    return [d for d in bounds if d]



def _remember_period(profile):
    profile.previous_periods = [*profile.previous_periods, {
        "start": profile.started_on.isoformat(), "end": profile.ended_on.isoformat(),
        "subject": profile.subject, "external_id": profile.external_id,
        **({"archive_reason": profile.archive_reason} if profile.archive_reason else {}),
    }]
    profile.archive_reason = None


def _activate(profile, day):
    _remember_period(profile)
    profile.started_on = day
    profile.ended_on = None
    profile.restore_on = None
    profile.is_active = True


def _lock_sqlite(db):
    # SQLite ignores FOR UPDATE. Serialize scheduling and activation before reading.
    if db.get_bind().dialect.name == "sqlite":
        connection = db.connection()
        if not connection.connection.driver_connection.in_transaction:
            connection.exec_driver_sql("BEGIN IMMEDIATE")


def activate_due_profiles(db, today):
    due = db.query(TeacherModel).filter(TeacherModel.restore_on <= today, TeacherModel.is_active.is_(False))
    if not db.query(due.exists()).scalar():
        return
    _lock_sqlite(db)
    for profile in due.with_for_update().all():
        _activate(profile, profile.restore_on)
        db.add(AuditEventModel(
            actor_id=None, action=AuditAction.UPDATE, entity_type=AuditEntityType.TEACHER,
            entity_id=profile.id, school_id=profile.school_id, purpose="restore",
            changes={"started_on": profile.started_on.isoformat(), "automatic": True},
        ))
    db.commit()


def change_period(db, school_id, teacher_id, data: TeacherArchive | TeacherRestore | None, actor_id):
    _lock_sqlite(db)
    profile = db.query(TeacherModel).filter_by(
        school_id=school_id, id=teacher_id
    ).with_for_update().first()
    if not profile:
        raise HTTPException(404, "Педагог не найден в этой школе")
    uid = profile.user_id
    archive = isinstance(data, TeacherArchive)
    today = current_local_date()
    changes = data.model_dump(mode="json") if data else {}
    purpose = "archive" if archive else "restore"
    if profile.restore_on:
        changes["previous_restore_on"] = profile.restore_on.isoformat()
        if profile.restore_on <= today:
            raise HTTPException(409, "Дата восстановления уже наступила. Обновите список педагогов")
    if data is None:
        if not profile.restore_on:
            raise HTTPException(409, "Восстановление не запланировано")
        profile.restore_on = None
        purpose = "cancel_restore"
    elif archive:
        if not profile.is_active:
            raise HTTPException(409, "Профиль уже в архиве")
        dates = _record_dates(db, profile)
        start = profile.started_on or min([profile.created_at.date(), *dates])
        if not start <= data.ended_on <= today:
            raise HTTPException(422, "Выберите дату от начала работы до сегодняшнего дня")
        if dates and max(dates) > data.ended_on:
            raise HTTPException(409, "Есть журналы или анкеты позже выбранной даты")
        profile.started_on = start
        profile.ended_on = data.ended_on
        profile.archive_reason = data.archive_reason
        profile.is_active = False
        if data.revoke_access and uid is not None:
            link = db.query(UserSchoolAccessModel).filter_by(user_id=uid, school_id=school_id).first()
            if link:
                db.add(AuditEventModel(
                    actor_id=actor_id, action=AuditAction.REVOKE, entity_type=AuditEntityType.USER_SCHOOL_ACCESS,
                    school_id=school_id, entity_id=link.id, changes={"user_id": uid},
                ))
                db.delete(link)
    else:
        if profile.is_active or not profile.ended_on or not profile.started_on:
            raise HTTPException(409, "Для восстановления нужен завершённый период работы")
        if data.started_on <= profile.ended_on:
            raise HTTPException(422, "Дата начала должна быть после последнего дня работы")
        if uid is not None and db.query(TeacherModel).filter(
            TeacherModel.user_id == uid, TeacherModel.id != teacher_id,
            TeacherModel.is_active.is_(True) | TeacherModel.restore_on.isnot(None) | (TeacherModel.ended_on >= data.started_on),
        ).first():
            raise HTTPException(409, "В другой школе уже есть действующий профиль, запланировано восстановление или пересекаются даты работы")
        if data.started_on > today:
            purpose = "reschedule_restore" if profile.restore_on else "schedule_restore"
            profile.restore_on = data.started_on
        else:
            _activate(profile, data.started_on)
    db.add(AuditEventModel(
        actor_id=actor_id, action=AuditAction.UPDATE, entity_type=AuditEntityType.TEACHER,
        entity_id=teacher_id, school_id=school_id, purpose=purpose, changes=changes,
    ))
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "Профиль изменился. Обновите список педагогов") from exc
    return {"id": teacher_id, "is_active": profile.is_active, "restore_on": profile.restore_on}

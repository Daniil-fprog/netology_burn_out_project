from dataclasses import dataclass
from datetime import timedelta
from decimal import Decimal

from app.core.enum import DailyLogStatus, WorkLocation, WorkTypeCode
from app.models.teacher import TeacherModel
from app.models.workload import ActualWorkEntryModel, DailyWorkLogModel


def total(entries: list[ActualWorkEntryModel]) -> Decimal:
    """Суммирует длительность всех фактических работ в часах."""

    return sum((Decimal(entry.duration_hours) for entry in entries), Decimal("0"))


@dataclass(frozen=True)
class WorkloadHours:
    total: Decimal
    at_school: Decimal
    at_home: Decimal
    other: Decimal


def calculate_workload(entries: list[ActualWorkEntryModel]) -> WorkloadHours:
    """Считает часы по месту работы для дневника и аналитики."""
    hours = {location: Decimal("0") for location in WorkLocation}
    for entry in entries:
        hours[entry.location] += Decimal(entry.duration_hours)
    return WorkloadHours(
        total=total(entries),
        at_school=hours[WorkLocation.SCHOOL],
        at_home=hours[WorkLocation.HOME],
        other=hours[WorkLocation.OTHER],
    )


def _hours_by_work_type(entries: list) -> dict[str, Decimal]:
    """Группирует фактические часы по коду вида работы."""

    result: dict[str, Decimal] = {}
    for entry in entries:
        code = entry.work_type.code
        result[code] = result.get(code, Decimal("0")) + Decimal(entry.duration_hours)
    return result


def daily_dict(teacher: TeacherModel, actual_log: DailyWorkLogModel) -> dict:
    """Формирует API-представление дневного журнала фактической нагрузки."""
    actual_entries = list(actual_log.entries)
    hours = calculate_workload(actual_entries)
    actual_hours = _hours_by_work_type(actual_entries)

    def num(value):
        """Преобразует числовое значение в float, сохраняя отсутствие значения."""

        return float(value) if value is not None else None

    return {
        "teacher_id": teacher.id,
        "external_teacher_id": teacher.external_id,
        "work_date": actual_log.work_date.isoformat(),
        "day_type": actual_log.day_type,
        "actual": {
            "id": actual_log.id,
            "version": str(actual_log.updated_at.timestamp()),
            "status": actual_log.status,
            "total_hours": num(hours.total),
            "total_complete": actual_log.status == DailyLogStatus.COMPLETED,
            "entries": [
                {
                    "id": entry.id,
                    "work_type_id": entry.work_type_id,
                    "duration_hours": num(entry.duration_hours),
                    "location": entry.location,
                    "comment": entry.comment,
                }
                for entry in actual_entries
            ],
            **{
                f"actual_{code.value}_hours": num(
                    actual_hours.get(code.value, Decimal("0"))
                )
                for code in WorkTypeCode
            },
            "at_school_hours": num(hours.at_school),
            "at_home_hours": num(hours.at_home),
            "comment": actual_log.comment,
        },
        "metrics": {
            "at_home_share": num(hours.at_home / hours.total) if hours.total else None,
            "week_start": (
                actual_log.work_date - timedelta(days=actual_log.work_date.weekday())
            ).isoformat(),
        },
    }

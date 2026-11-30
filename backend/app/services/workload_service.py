from datetime import timedelta
from decimal import Decimal

from app.models.teacher import TeacherModel
from app.models.workload import ActualWorkEntryModel, DailyWorkLogModel


WORK_TYPE_CODES = (
    "lessons",
    "substitutions",
    "preparation",
    "grading",
    "documentation",
    "parent_communication",
    "class_management",
    "meetings_methodology",
    "other",
)


def total(entries: list[ActualWorkEntryModel]) -> Decimal:
    return sum((Decimal(entry.duration_hours) for entry in entries), Decimal("0"))


def _hours_by_work_type(entries: list) -> dict[str, Decimal]:
    result: dict[str, Decimal] = {}
    for entry in entries:
        code = entry.work_type.code
        result[code] = result.get(code, Decimal("0")) + Decimal(entry.duration_hours)
    return result


def daily_dict(teacher: TeacherModel, actual_log: DailyWorkLogModel) -> dict:
    """Serialize one actual workload day using MVP tables only."""
    actual_entries = list(actual_log.entries)
    actual_total = total(actual_entries)
    actual_hours = _hours_by_work_type(actual_entries)
    at_school = sum(
        (Decimal(entry.duration_hours) for entry in actual_entries if entry.location == "school"),
        Decimal("0"),
    )
    at_home = sum(
        (Decimal(entry.duration_hours) for entry in actual_entries if entry.location == "home"),
        Decimal("0"),
    )

    def num(value):
        return float(value) if value is not None else None

    return {
        "teacher_id": teacher.id,
        "external_teacher_id": teacher.external_id,
        "work_date": actual_log.work_date.isoformat(),
        "day_type": actual_log.day_type,
        "actual": {
            "id": actual_log.id,
            "status": actual_log.status,
            "total_hours": num(actual_total),
            "total_complete": actual_log.status == "completed",
            **{
                f"actual_{code}_hours": num(actual_hours.get(code, Decimal("0")))
                for code in WORK_TYPE_CODES
            },
            "at_school_hours": num(at_school),
            "at_home_hours": num(at_home),
            "comment": actual_log.comment,
        },
        "metrics": {
            "at_home_share": num(at_home / actual_total) if actual_total else None,
            "week_start": (
                actual_log.work_date - timedelta(days=actual_log.work_date.weekday())
            ).isoformat(),
        },
    }

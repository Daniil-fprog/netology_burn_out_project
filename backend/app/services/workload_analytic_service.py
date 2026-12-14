"""Helpers for workload analytics, pseudonymization and safe tabular exports."""

import hashlib
import hmac
from decimal import Decimal
from typing import Any

from app.core.config import EXCLUDED_DAY_TYPES, HOURS_PER_DAY, PSEUDONYM_SECRET, WORKDAYS


def pseudo(teacher_id: str) -> str:
    """Создаёт стабильный необратимый ключ преподавателя для аналитики и экспорта."""

    return hmac.new(
        PSEUDONYM_SECRET.encode(), teacher_id.encode(), hashlib.sha256
    ).hexdigest()[:24]


def safe_cell(value: Any) -> Any:
    """Защищает текст от интерпретации как формулы в табличном редакторе."""

    if isinstance(value, str) and value.lstrip("\x00\t\r\n ").startswith(
        ("=", "+", "-", "@")
    ):
        return "'" + value
    return value


def reference_hours(day, kind):
    if day.weekday() not in WORKDAYS or kind in EXCLUDED_DAY_TYPES:
        return Decimal(0)
    return HOURS_PER_DAY


def time_comparison(actual, reference):
    if actual is None:
        return [None, None, None, None, "Нет журнала"]
    delta = actual - reference
    ratio = delta / reference if reference else None
    if not reference and not actual:
        label = "Нет рабочих дней"
    elif delta > 0:
        label = "Выше ориентира"
    elif delta < 0:
        label = "Ниже ориентира"
    else:
        label = "На уровне ориентира"
    return [actual, reference, delta, ratio, label]


def comparison_dict(actual, reference):
    if actual is None:
        return None
    _, _, delta, ratio, label = time_comparison(actual, reference)
    return {
        "hours": float(actual),
        "reference": float(reference),
        "delta": float(delta),
        "ratio": float(ratio) if ratio is not None else None,
        "label": label,
    }

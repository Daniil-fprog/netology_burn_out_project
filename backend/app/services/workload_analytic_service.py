"""Helpers for workload analytics, pseudonymization and safe tabular exports."""

import hashlib
import hmac
from typing import Any

from app.core.config import PSEUDONYM_SECRET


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

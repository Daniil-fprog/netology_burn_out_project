"""SQL pagination for filtered, deterministically ordered queries."""

from collections.abc import Callable

from sqlalchemy.orm import Query


def paginate(
    query: Query, page: int, page_size: int, serialize: Callable, *, total: int | None = None
) -> dict:
    if total is None:
        total = query.order_by(None).count()
    offset = (page - 1) * page_size
    rows = query.offset(offset).limit(page_size).all() if offset < total else []
    return {
        "page": page,
        "page_size": page_size,
        "total": total,
        "items": [serialize(row) for row in rows],
    }

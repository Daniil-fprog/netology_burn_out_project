from app.models import SchoolModel
from app.utils.pagination import paginate


def test_paginate_returns_requested_slice_and_total(db_session):
    db_session.add_all(SchoolModel(name=str(i)) for i in range(1, 6))
    db_session.flush()
    query = db_session.query(SchoolModel).order_by(SchoolModel.name)
    assert paginate(query, 2, 2, lambda school: school.name) == {
        "page": 2,
        "page_size": 2,
        "total": 5,
        "items": ["3", "4"],
    }
    assert paginate(query, 4, 2, lambda school: school.name)["items"] == []

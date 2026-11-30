"""Schools used to limit the organizational data scope."""

from sqlalchemy import Column, String

from app.db.database import Base
from app.models.base import TimestampMixin, new_uuid


class SchoolModel(TimestampMixin, Base):
    """A school whose teachers and workload records form one access scope."""

    __tablename__ = "schools"

    id = Column(String(36), primary_key=True, default=new_uuid)
    name = Column(String(255), nullable=False)
    external_code = Column(String(80), unique=True)

"""Actual teacher workload models for MVP 1."""

from sqlalchemy import (
    CheckConstraint,
    Column,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship

from app.core.enum import DailyLogStatus
from app.db.database import Base
from app.models.base import TimestampMixin, new_uuid


class DailyWorkLogModel(TimestampMixin, Base):
    """Status and ownership of a teacher's daily time sheet."""

    __tablename__ = "workload_daily_logs"
    __table_args__ = (
        CheckConstraint("status IN ('not_started', 'draft', 'completed')", name="ck_daily_work_log_status"),
        UniqueConstraint("teacher_id", "work_date", name="uq_daily_work_log_teacher_date"),
    )

    id = Column(String(36), primary_key=True, default=new_uuid)
    teacher_id = Column(String(36), ForeignKey("teachers.id", ondelete="RESTRICT"), nullable=False, index=True)
    work_date = Column(Date, nullable=False, index=True)
    day_type = Column(String(40), nullable=False)
    status = Column(String(20), nullable=False, default=DailyLogStatus.NOT_STARTED)
    comment = Column(Text)
    completed_at = Column(DateTime(timezone=True))
    completed_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"))

    entries = relationship("ActualWorkEntryModel", back_populates="daily_log", cascade="all, delete-orphan")


class ActualWorkEntryModel(TimestampMixin, Base):
    """One actual time entry."""

    __tablename__ = "workload_actual_entries"
    __table_args__ = (
        CheckConstraint(
            "duration_hours > 0 AND duration_hours <= 24",
            name="ck_actual_work_duration_hours_daily_bound",
        ),
        CheckConstraint("location IN ('school', 'home', 'other')", name="ck_actual_work_location"),
    )

    id = Column(String(36), primary_key=True, default=new_uuid)
    daily_log_id = Column(
        String(36),
        ForeignKey("workload_daily_logs.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    work_type_id = Column(String(36), ForeignKey("workload_types.id", ondelete="RESTRICT"), nullable=False, index=True)
    duration_hours = Column(Numeric(10, 4), nullable=False)
    location = Column(String(20), nullable=False)
    comment = Column(Text)
    created_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"))
    updated_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"))

    daily_log = relationship("DailyWorkLogModel", back_populates="entries")
    work_type = relationship("WorkTypeModel")

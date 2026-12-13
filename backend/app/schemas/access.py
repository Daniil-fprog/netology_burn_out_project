"""Schemas for assigning users to schools."""

from datetime import datetime

from pydantic import BaseModel, ConfigDict

from app.core.enum import RoleCode
from app.schemas.common import ORMModel


class AccessCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    user_id: int


class RoleGrant(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: RoleCode


class UserSchoolAssignmentOut(ORMModel):
    id: str
    user_id: int
    school_id: str
    created_at: datetime
    updated_at: datetime

"""Schemas for roles and role assignments; no permission entities yet."""

from datetime import datetime

from app.core.enum import RoleCode
from app.schemas.common import ORMModel


class RoleOut(ORMModel):
    id: str
    code: RoleCode
    name: str
    description: str | None
    created_at: datetime
    updated_at: datetime
class UserRoleOut(ORMModel):
    id: str
    user_id: int
    role_id: str
    created_at: datetime
    updated_at: datetime

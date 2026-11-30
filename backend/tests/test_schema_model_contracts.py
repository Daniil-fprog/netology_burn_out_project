"""Keep public read schemas aligned with their SQLAlchemy tables."""

import pytest

import app.models
import app.schemas
from app.db.database import Base
from app.models.access import UserSchoolAccessModel
from app.models.audit import AuditEventModel
from app.models.organization import SchoolModel
from app.models.role import RoleModel, UserRoleModel
from app.models.survey import (
    SurveyAnswerModel,
    SurveyNLPAnalysisModel,
    SurveyQuestionModel,
    SurveyResponseModel,
    SurveyTemplateModel,
)
from app.models.teacher import TeacherModel
from app.models.user import UserModel
from app.models.work_type import WorkTypeModel
from app.models.workload import ActualWorkEntryModel, DailyWorkLogModel
from app.schemas.access import UserSchoolAssignmentOut
from app.schemas.audit import AuditEventOut
from app.schemas.organization import SchoolOut
from app.schemas.role import RoleOut, UserRoleOut
from app.schemas.survey import (
    SurveyAnswerOut,
    SurveyNLPAnalysisOut,
    SurveyQuestionOut,
    SurveyResponseOut,
    SurveyTemplateOut,
)
from app.schemas.teacher import TeacherOut
from app.schemas.user import UserOut
from app.schemas.work_type import WorkTypeOut
from app.schemas.workload import ActualWorkEntryOut, DailyWorkLogOut


SCHEMA_MODEL_PAIRS = [
    (UserSchoolAssignmentOut, UserSchoolAccessModel, set()),
    (AuditEventOut, AuditEventModel, set()),
    (SchoolOut, SchoolModel, set()),
    (RoleOut, RoleModel, set()),
    (UserRoleOut, UserRoleModel, set()),
    (SurveyTemplateOut, SurveyTemplateModel, set()),
    (SurveyQuestionOut, SurveyQuestionModel, set()),
    (SurveyResponseOut, SurveyResponseModel, set()),
    (SurveyAnswerOut, SurveyAnswerModel, set()),
    (SurveyNLPAnalysisOut, SurveyNLPAnalysisModel, set()),
    (TeacherOut, TeacherModel, set()),
    (UserOut, UserModel, {"password_hash"}),
    (WorkTypeOut, WorkTypeModel, set()),
    (DailyWorkLogOut, DailyWorkLogModel, set()),
    (ActualWorkEntryOut, ActualWorkEntryModel, set()),
]


@pytest.mark.parametrize("schema,model,private_fields", SCHEMA_MODEL_PAIRS)
def test_read_schema_covers_model_columns(schema, model, private_fields):
    model_columns = set(model.__table__.columns.keys()) - private_fields
    assert model_columns <= set(schema.model_fields)


def test_model_package_exports_all_mvp_tables():
    exported_tables = {
        getattr(app.models, name).__tablename__ for name in app.models.__all__
    }
    assert exported_tables == set(Base.metadata.tables)

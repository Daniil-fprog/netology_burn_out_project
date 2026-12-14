from enum import Enum


class RoleCode(str, Enum):
    TEACHER = "teacher"
    DIRECTOR = "director"
    HEAD = "head"
    GROUP_HEAD = "group_head"
    SYSTEM_ADMIN = "system_admin"


class WorkLocation(str, Enum):
    SCHOOL = "school"
    HOME = "home"
    OTHER = "other"


class WorkTypeCode(str, Enum):
    LESSONS = "lessons"
    SUBSTITUTIONS = "substitutions"
    PREPARATION = "preparation"
    GRADING = "grading"
    DOCUMENTATION = "documentation"
    PARENT_COMMUNICATION = "parent_communication"
    CLASS_MANAGEMENT = "class_management"
    MEETINGS_METHODOLOGY = "meetings_methodology"
    OTHER = "other"


class DayType(str, Enum):
    SCHOOL_DAY = "Учебный день"
    WEEKEND = "Выходной"
    HOLIDAY = "Каникулы"
    VACATION = "Отпуск"
    SICK_LEAVE = "Больничный"
    OTHER = "Другое"


class DailyLogStatus(str, Enum):
    NOT_STARTED = "not_started"
    DRAFT = "draft"
    COMPLETED = "completed"


class SurveyCadence(str, Enum):
    DAILY = "daily"
    WEEKLY = "weekly"
    MONTHLY = "monthly"


class SurveyResponseStatus(str, Enum):
    DRAFT = "draft"
    APPROVED = "approved"
    WITHDRAWN = "withdrawn"
    DEACTIVATED = "deactivated"


class SurveyTemplateStatus(str, Enum):
    DRAFT = "draft"
    PUBLISHED = "published"


class SurveySource(str, Enum):
    WEB_FORM = "web_form"
    MOBILE = "mobile"
    API = "api"
    LEGACY_EXCEL = "legacy_excel"


class SurveyQuestionType(str, Enum):
    INTEGER_SCALE = "integer_scale"
    SINGLE_CHOICE = "single_choice"
    LONG_TEXT = "long_text"


class SurveyNLPAnalysisStatus(str, Enum):
    PENDING = "pending"
    PROCESSING = "processing"
    COMPLETED = "completed"
    FAILED = "failed"


class SurveyExportPurpose(str, Enum):
    RESPONSES = "responses"


class AuditAction(str, Enum):
    CREATE = "create"
    UPDATE = "update"
    ARCHIVE = "archive"
    GRANT = "grant"
    REVOKE = "revoke"
    APPROVE = "approve"
    DEACTIVATE = "deactivate"
    CORRECT = "correct"
    EXPORT = "export"


class AuditEntityType(str, Enum):
    USER_ROLE = "user_role"
    SCHOOL = "school"
    TEACHER = "teacher"
    USER_SCHOOL_ACCESS = "user_school_access"
    WORK_TYPE = "work_type"
    WORKLOAD_DAILY_LOGS = "workload_daily_logs"
    SURVEY_RESPONSE = "survey_response"
    SURVEYS = "surveys"

from enum import Enum


class RoleCode(str, Enum):
    TEACHER = "teacher"
    DIRECTOR = "director"
    HEAD = "head"
    GROUP_HEAD = "group_head"
    SYSTEM_ADMIN = "system_admin"


class WorkUnit(str, Enum):
    TEACHING_HOUR = "teaching_hour"
    CLOCK_HOUR = "clock_hour"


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
    DEACTIVATED = "deactivated"

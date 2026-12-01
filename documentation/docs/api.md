# API MVP 1

Все прикладные маршруты имеют префикс `/api/v1`. Маршруты `/health`, `/docs`, `/openapi.json` и `/redoc` остаются без версионного префикса.

## Система и авторизация

- `GET /api/v1/home`
- `POST /api/v1/users/register`
- `POST /api/v1/users/login`
- `GET /api/v1/users/me`
- `GET /api/v1/users/`
- `GET /api/v1/users/{userId}`

## Школы, преподаватели и доступ

- `POST /api/v1/schools`
- `GET /api/v1/schools`
- `POST /api/v1/schools/{school_id}/teachers`
- `GET /api/v1/schools/{school_id}/teachers`
- `POST /api/v1/schools/{school_id}/members`

## Виды работ

- `GET /api/v1/work-types`
- `POST /api/v1/work-types`
- `PATCH /api/v1/work-types/{work_type_id}`
- `POST /api/v1/work-types/{work_type_id}/archive`

## Фактическая нагрузка

- `POST /api/v1/schools/{school_id}/workload/daily`
- `GET /api/v1/schools/{school_id}/workload/daily`
- `PATCH /api/v1/schools/{school_id}/workload/daily/{record_id}`

## Опросы

- `GET /api/v1/schools/{school_id}/surveys`
- `GET /api/v1/schools/{school_id}/surveys/{code}`
- `GET /api/v1/schools/{school_id}/surveys/{code}/versions/{version}`
- `POST /api/v1/schools/{school_id}/surveys/templates/import`
- `POST /api/v1/schools/{school_id}/survey-responses`
- `GET /api/v1/schools/{school_id}/survey-responses`
- `GET /api/v1/schools/{school_id}/survey-responses/{response_id}`
- `POST /api/v1/schools/{school_id}/survey-responses/{response_id}/corrections`
- `POST /api/v1/schools/{school_id}/survey-responses/{response_id}/approve`

Создание и исправление ответа ставят все непустые значения вопросов типа
`long_text` в очередь асинхронного NLP-анализа. Актуальные результаты возвращаются
в поле `text_analyses`; прежние результаты исправленного комментария сохраняются
в БД с `stale=true`.

## Аналитика и экспорт

- `GET /api/v1/schools/{school_id}/survey-analytics/completion`
- `GET /api/v1/schools/{school_id}/surveys/exports`
- `GET /api/v1/schools/{school_id}/teachers/{teacher_id}/workload-and-wellbeing`

Подробные права и правила ответов приведены в [ТЗ MVP 1](TZ_MVP_1.md). Актуальные схемы запросов и ответов доступны в Swagger UI после запуска приложения.

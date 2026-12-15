# Тест-кейсы Postman для MVP 1

Используйте коллекцию `BurnOut_MVP1.postman_collection.json`. Выполняйте разделы по порядку: `01` → `08`.

## 1. Подготовка

1. Примените миграцию и запустите backend, Redis и отдельный NLP worker:

   ```bash
   docker compose up --build -d
   ```

   Backend должен быть доступен на `http://127.0.0.1:8000`. Проверить очередь можно командой `docker compose logs -f redis nlp-worker`.
2. В переменной коллекции `base_url` укажите адрес backend.
3. По умолчанию используется администратор:
   - логин: `daniil`;
   - пароль: `admin123`.
4. Укажите даты:
   - `test_date` — дата нагрузки не позднее сегодняшней по часовому поясу приложения. Дата анкеты устанавливается сервером;
   - `date_from` — начало периода, например `2026-11-01`;
   - `date_to` — конец периода, например `2026-11-30`.

ID и токены коллекция сохраняет автоматически.

## 2. Система и авторизация

| Проверка | Что отправить | Что должно произойти |
|---|---|---|
| Health check | `GET /health` | `200`, тело `{"status":"ok"}` |
| API v1 | `GET /api/v1/home` | `200`, сообщение `FastAPI работает` |
| Вход администратора | `POST /api/v1/users/login` с `daniil/admin123` | `200`, получен `access_token` |
| Неверный пароль | Тот же запрос с неправильным паролем | `401` |
| Регистрация преподавателя | `name`, уникальный `login`, `password` | `200`, получен числовой `id` |
| Повторный логин | Зарегистрировать пользователя с тем же `login` | `400` |
| Запрос без JWT | `GET /api/v1/users/me` без Bearer Token | `401` |
| Текущий пользователь | `GET /api/v1/users/me` с JWT | `200`, данные владельца токена |

Пример регистрации:

```json
{
  "name": "Тестовый преподаватель",
  "login": "teacher_test_1",
  "password": "postman123",
  "phone": null
}
```

## 3. Права system_admin

| Проверка | Что отправить | Что должно произойти |
|---|---|---|
| Список пользователей | `GET /api/v1/users/` с токеном администратора | `200`, массив пользователей |
| Пользователь по ID | `GET /api/v1/users/{teacher_user_id}` | `200`, один объект пользователя с соответствующим `id` |
| Запрет для teacher | Повторить эти запросы с токеном преподавателя | `403` |
| Создание школы администратором | `POST /api/v1/schools` | `201`, получен `school_id` |
| Запрет создания школы | Повторить с токеном преподавателя | `403` |
| Глобальный доступ администратора | `GET /api/v1/schools` | `200`, созданная школа есть в списке без отдельного доступа администратора |

Тело создания школы:

```json
{
  "name": "Тестовая школа",
  "external_code": "school-test-1"
}
```

## 4. Преподаватель и доступ к школе

### Создание профиля

`POST /api/v1/schools/{school_id}/teachers` с токеном администратора:

```json
{
  "user_id": {{teacher_user_id}},
  "external_id": "teacher-test-1",
  "full_name": "Тестовый преподаватель",
  "subject": "Математика"
}
```

Ожидается: `201`, в ответе есть строковый `id`. Он сохраняется как `teacher_id`.

### Независимая выдача роли и доступа

1. Отправьте `POST /api/v1/users/{{teacher_user_id}}/roles` с телом `{"role":"teacher"}`. Ожидается 201 и массив ролей с `teacher`.
2. Отправьте `POST /api/v1/schools/{{school_id}}/members` с телом `{"user_id":{{teacher_user_id}}}`. Ожидается 201 и поля `id`, `user_id`, `school_id`.
3. Повтор каждого запроса возвращает 409. Поле `role` в запросе на добавление в школу даёт 422.
4. После остальных проверок удалите привязку через `DELETE /api/v1/schools/{{school_id}}/members/{{teacher_user_id}}` (204). Проверьте через `GET /api/v1/users/{{teacher_user_id}}/roles`, что роль сохранилась.
5. Верните привязку и снимите роль через `DELETE /api/v1/users/{{teacher_user_id}}/roles/teacher` (200). Проверьте через `GET /api/v1/users/{{teacher_user_id}}/schools`, что школа осталась в списке.

## 5. Виды работ

| Проверка | Что отправить | Что должно произойти |
|---|---|---|
| Список | `GET /api/v1/work-types?include_archived=false` | `200`, массив активных видов работ |
| Создание | `POST /api/v1/work-types` | `201`, создан новый вид работы |
| Изменение | `PATCH /api/v1/work-types/{id}` | `200`, поля изменены |
| Архивирование | `POST /api/v1/work-types/{id}/archive` | `200`, `is_active=false` |
| Запрет для teacher | Создание, изменение или архивирование с JWT teacher | `403` |

Тело создания:

```json
{
  "code": "postman_test",
  "name": "Тестовая работа",
  "category_group": "other",
  "complexity_weight": 0.1,
  "requires_comment": false
}
```

Для повторного запуска измените `code`, так как он должен быть уникальным.

## 6. Фактическая нагрузка преподавателя

Выполняйте с токеном преподавателя.

### Создание дневной записи

`POST /api/v1/schools/{school_id}/workload/daily`:

```json
{
  "teacher_id": "{{teacher_id}}",
  "work_date": "{{test_date}}",
  "day_type": "Учебный день",
  "status": "draft",
  "comment": "Тест Postman",
  "entries": [
    {
      "duration_hours": 2.5,
      "work_type_id": "{{work_type_id}}",
      "location": "school",
      "comment": "Проведение занятий"
    }
  ]
}
```

Ожидается: `201`, `actual.id` сохраняется как `daily_log_id`, `actual.total_hours=2.5`. В `actual.entries` возвращается строка с `id`, `work_type_id`, `duration_hours`, `location` и `comment`.

### Изменение записи

`PATCH /api/v1/schools/{school_id}/workload/daily/{daily_log_id}`:

```json
{
  "status": "completed",
  "comment": "Рабочий день завершён"
}
```

Ожидается: `200`, `actual.status=completed`, `actual.total_complete=true`.

### Отчёт за выбранный период

- `GET .../workload/daily?date_from=...` — `200`, отчёт за один день, запись находится в `items`;
- `GET .../workload/daily?date_from=...&date_to=...` — `200`, отчёт за период, в `summary` есть `actual_hours`, `weekend_hours`, `observed_days` и `completed_days`.
- `GET .../workload/daily?date_from={{date_to}}&date_to={{date_from}}` — `422`, обратный период отклонён.

### Ошибки

- повторная запись того же преподавателя на ту же дату — `409`;
- чужой `teacher_id` — `403`;
- неизвестный или архивный `work_type_id` — `422`;
- сумма работ больше 24 часов — `422`;
- неправильный `sort` — `422`.
- `date_from` позже `date_to` — `422`.

## 7. Опросы и согласие

Выполняйте с токеном преподавателя.

### Каталог

| Запрос | Ожидается |
|---|---|
| `GET .../surveys` | `200`, ежедневная доступна каждый день, еженедельная по пятницам, ежемесячная в последнюю пятницу месяца |
| `GET .../surveys/daily_checkin` | `200`, текущая версия опроса |
| `GET .../surveys/daily_checkin/versions/1.0.0` | `200`, версия `1.0.0` |

Согласие не создаётся отдельным запросом. Флаг `consent_given` передаётся вместе с ответом на опрос.

### Создание прохождения с ответами

`POST /api/v1/schools/{school_id}/survey-responses`:

```json
{
  "survey_code": "daily_checkin",
  "survey_version": "1.0.0",
  "source": "web_form",
  "consent_given": true,
  "answers": {
    "fatigue_score": 3,
    "stress_score": 2,
    "workload_perception": 3,
    "emotional_exhaustion_today": 2,
    "recovery_capacity": 4,
    "control_over_tasks": 4,
    "main_overload_source": "documentation",
    "today_workload_feeling": "Нагрузка была умеренной, к вечеру появилась усталость."
  }
}
```

Дату прохождения и границы периода backend определяет самостоятельно по текущей
дате и периодичности шаблона.

Ожидается: `201`, статус `draft`, получен `survey_response_id`, а все ответы сохранены в `answers`. Текстовый ответ ставится в Redis-очередь, поэтому начальный статус анализа может быть `pending`, `processing` или уже `completed`.

Запрос `Получить ответ и проверить NLP-анализ` можно повторить через несколько секунд. При статусе `completed` поле `result` должно содержать `sentiment_label`, `sentiment_score` и `model_confidence`. Статус `failed` означает ошибку перевода или ML-модели; подробность находится в `error_code`.

### Исправление и подтверждение

1. `POST .../survey-responses/{survey_response_id}/corrections` с `description` и изменяемыми `answers` — `200`, ответы изменены, `lock_version` увеличен, `updated_at` обновлён.
2. `POST .../survey-responses/{survey_response_id}/approve` с телом `{ "status": "approved" }` — `200`, статус `approved`.
3. Повторное исправление после подтверждения — `409`.
4. `GET .../survey-responses/{survey_response_id}` — `200`, ответы доступны владельцу.
5. `GET .../survey-responses?teacher_id=...` — `200`, ответ находится в `items`.

Проверки ошибок:

- создание с `consent_given=false` или без поля согласия — `422`;
- создание без всех обязательных ответов — `422`;
- значение шкалы меньше 1 или больше 5 — `422`;
- неизвестный код вопроса — `422`;
- второй активный ответ за тот же период — `409`;
- `date_from` позже `date_to` в списке ответов — `422`;

## 8. Аналитика и экспорт

Выполняйте с JWT администратора до деактивации ответа.

| Проверка | Что отправить | Что должно произойти |
|---|---|---|
| Охват | `GET .../survey-analytics/completion?date_from=...&date_to=...` | `200`, для преподавателя есть фактическое число подтверждённых опросов `completed` и разбивка `by_cadence` |
| Обратный период охвата | Поменять `date_from` и `date_to` местами | `422`, `detail="date_from позже date_to"` |
| Нагрузка и самочувствие | `GET .../teachers/{teacher_id}/workload-and-wellbeing?date_from=...&date_to=...` | `200`, запись содержит `workload` и `surveys` |
| Экспорт JSON | `GET .../surveys/exports?format=json` | `200`, есть `consent_given` и `consented_at`, преподаватель указан как `teacher_key`, сырого ФИО и текстовых комментариев нет |
| Экспорт CSV | Изменить `format` на `csv` | `200`, скачивается CSV |
| Экспорт XLSX | Изменить `format` на `xlsx` | `200`, скачивается XLSX |

Коллекция содержит отдельные запросы для JSON, CSV и XLSX. Для `workload-and-wellbeing` и экспорта также добавлены проверки обратного периода: `date_from` позже `date_to` должно возвращать `422` с `detail="date_from позже date_to"`.

## 9. Импорт шаблонов опросов

В запросе `Импорт шаблонов опросов` выберите файл:

`app/backend/app/data/teacher_wellbeing_surveys.json`

- `dry_run=true` — ожидается `200`, `valid=true`, показано количество шаблонов и вопросов;
- `dry_run=false` — ожидается `200`, совместимые шаблоны импортированы или пропущены как уже существующие;
- повреждённый JSON — `400`;
- запрос с JWT преподавателя — `403`.

## 10. Деактивация прохождения

Эти запросы выполняйте последними.

1. С JWT системного администратора вызовите `POST .../survey-responses/{survey_response_id}/approve` с телом `{ "status": "deactivated" }` — `200`, статус `deactivated`.
2. Запрос деактивации с JWT преподавателя — `403`.
3. Повторная деактивация системным администратором — `200`, состояние не меняется.
4. Попытка преподавателя исправить деактивированный опрос — `409`, `detail="Исправлять можно только черновик опроса"`.

## 11. Проверка аудита

Публичного endpoint для чтения аудита в MVP 1 нет. После тестов проверьте SQLite:

```sql
SELECT action, entity_type, entity_id, school_id, actor_id, changed_at
FROM audit_events
ORDER BY changed_at DESC;
```

Должны присутствовать события:

- `create / school`;
- `create / teacher`;
- `grant / user_school_access`;
- `create / work_type` и его изменение/архивирование;
- `create / workload_daily_logs` и `update / workload_daily_logs`;
- `export / surveys`;
- `deactivate / survey_response`;



## Дополнительные проверки коллекции (папка 09)

Используйте тестовые профили. При обычном запуске папка проверяет роли, школы, коллег и запрет будущей нагрузки. Изменяющие данные операции независимы от основного сценария. Для отдельного запроса задайте его значение `manual_action` из описания и затем очистите переменную. Это предотвращает случайное снятие доступа и ролей при запуске всей коллекции.

- Для `withdraw` используйте отправленную анкету до деактивации. Для `revoke-consent` требуется действующее согласие. После отзыва согласия ответы скрыты и исключены из экспорта.
- Для `archive` задайте последний день работы в `test_date`. Для `restore` укажите более позднюю дату в `restore_date`. Будущая дата появляется в `restore_on` ответа `GET /api/v1/users/me`. Действие `cancel-restore` отменяет план.
- Для `transfer` укажите другую школу в `target_school_id` и дату перевода в `test_date`. Для `remove-role` и `remove-access` проверьте отдельно список ролей и членство в школе.
- При создании и изменении журнала будущая дата, пропуск обязательного комментария и явный null для статуса или вида дня возвращают 422. Дату существующего журнала менять нельзя.
- Фильтры истории и экспорта принимают `draft`, `approved`, `withdrawn`, `deactivated`. Неизвестный статус возвращает 422. Для русских колонок CSV и JSON выберите `layout=report`, для технических ключей — `layout=raw`.

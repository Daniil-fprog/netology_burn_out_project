# Мониторинг нагрузки и самочувствия преподавателей — MVP 1

Приложение позволяет преподавателям фиксировать фактически затраченное время, проходить опросы о самочувствии и сопоставлять ответы с нагрузкой по датам. Система не ставит диагнозы и не выполняет автоматическую медицинскую или кадровую интерпретацию.

## Возможности

- регистрация, вход и JWT-авторизация;
- роли и прямой доступ пользователей к школам;
- учёт школ и профилей преподавателей;
- справочник видов работ;
- ввод, изменение и агрегация фактической нагрузки;
- версионируемые ежедневные, еженедельные и ежемесячные анкеты;
- история ответов, исправление черновиков и отзыв ответов;
- автоматический sentiment-анализ текстовых комментариев;
- аналитика охвата и совмещённое представление нагрузки и самочувствия;
- псевдонимизированный экспорт опросов в JSON, CSV и XLSX;
- аудит чувствительных изменений и экспортов.

В MVP 1 отсутствуют плановая нагрузка, нормы, импорт планов, группы школ и фоновые экспорты.

## Стек

- Backend: Python 3.12, FastAPI, Pydantic, SQLAlchemy, Alembic;
- NLP/ML: Transformers, PyTorch, scikit-learn, TF-IDF + Logistic Regression;
- Фоновые задачи: Redis и отдельный NLP worker;
- База данных: SQLite по умолчанию, PostgreSQL через `DATABASE_URL`;
- Frontend: HTML, CSS, JavaScript, Nginx;
- Тестирование: pytest, HTTPX;
- Инфраструктура: Docker, Docker Compose.

## Запуск через Docker Compose

```bash
mkdir -p data/db data/cache
docker compose up --build
```

- frontend: <http://localhost:8080>;
- backend: <http://localhost:8000>;
- Redis используется внутри Docker-сети для очереди NLP-задач;
- Swagger UI: <http://localhost:8000/docs>;
- health check: <http://localhost:8000/health>.

## Локальный запуск backend

```bash
cd backend
python3 -m venv venv
source venv/bin/activate
python -m pip install -r requirements-dev.txt
alembic upgrade head
python -m app.scripts.seed_database
uvicorn app.main:app --reload
```

## Тестирование

```bash
cd backend
pytest
```

Полные границы, роли, бизнес-правила и список API описаны в [ТЗ MVP 1](documentation/TZ_MVP_1.md).

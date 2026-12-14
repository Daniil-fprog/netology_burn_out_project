"""School Excel report. Link work and selected surveys only by profile and date."""

from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from io import BytesIO
from statistics import mean
from zoneinfo import ZoneInfo

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from sqlalchemy.orm import selectinload

from app.core.config import (
    APP_TIMEZONE, EXCLUDED_DAY_TYPES, HIGH_THRESHOLD, HOURS_PER_DAY, LOAD_CODES, LOW_THRESHOLD, MIN_ANSWERS,
    RESOURCE_CODES, REVERSE_SCORE_SUM, WEEKLY_REFERENCE, WORKDAYS,
)
from app.core.enum import DailyLogStatus, DayType, SurveyQuestionType
from app.models.organization import SchoolModel
from app.models.teacher import TeacherModel
from app.models.workload import ActualWorkEntryModel, DailyWorkLogModel
from app.services.workload_analytic_service import (
    pseudo, reference_hours, time_comparison,
)

CADENCES = {"daily": "Ежедневные", "weekly": "Еженедельные", "monthly": "Ежемесячные"}
LOCATIONS = ("school", "home", "other")
HOURS = ["Всего, ч", "В школе, ч", "Дома, ч", "Другое, ч"]
GREEN = "145C53"
PALETTE = ("D9EFEB", "ABDAD2", "6DB6A9", "2B8276", GREEN)


def work_days(db, school_id, start, end, teacher_ids=None):
    log = DailyWorkLogModel
    query = (
        db.query(log)
        .join(TeacherModel, TeacherModel.id == log.teacher_id)
        .filter(TeacherModel.school_id == school_id, log.status == DailyLogStatus.COMPLETED)
    )
    if teacher_ids is not None:
        query = query.filter(log.teacher_id.in_(teacher_ids))
    if start:
        query = query.filter(log.work_date >= start)
    if end:
        query = query.filter(log.work_date <= end)
    days = {}
    day_types = {}
    types = {}
    for record in query.options(
        selectinload(log.entries).joinedload(ActualWorkEntryModel.work_type)
    ):
        key = pseudo(record.teacher_id)
        teacher_types = types.setdefault(key, defaultdict(Counter))
        hours = Counter()
        for entry in record.entries:
            hours[entry.location] += entry.duration_hours
            teacher_types[entry.work_type.name][entry.location] += entry.duration_hours
        days[record.work_date, key] = hours
        day_types[record.work_date, key] = record.day_type
    return days, types, day_types


def day_label(day, recorded_type):
    if recorded_type == DayType.SCHOOL_DAY:
        return "Рабочий день"
    if recorded_type == DayType.WEEKEND:
        return "Выходной"
    return "Выходной" if day.weekday() not in WORKDAYS else "Рабочий день"


def hours_row(hours):
    if hours is None:
        return [None] * 4
    return [sum(hours.values()), *(hours[k] for k in LOCATIONS)]


def write(ws, row, values, *, header=False, scores=(), start=2):
    background = GREEN if header else ("EFF7F5" if row % 2 == 0 else "FFFFFF")
    ws.row_dimensions[row].height = 48 if header else 27
    for i, value in enumerate(values, start):
        cell = ws.cell(row, i, value)
        if isinstance(value, str):
            cell.data_type = "s"  # Titles and answer labels are never formulas.
        color = "FFFFFF" if header else "20332F"
        fill = background
        if i in scores and isinstance(value, int) and 1 <= value <= 5:
            fill = PALETTE[value - 1]
            color = "FFFFFF" if value >= 4 else GREEN
        cell.fill = PatternFill("solid", fgColor=fill)
        cell.font = Font(name="Calibri", size=10, bold=header or i in scores, color=color)
        cell.alignment = Alignment(vertical="center", horizontal="center", wrap_text=True)
        if isinstance(value, date):
            cell.number_format = "dd/mm/yyyy"
        elif not isinstance(value, (str, int)) and value is not None:
            cell.number_format = "0.00"


def band(ws, row, text, width, title=False):
    ws.merge_cells(start_row=row, start_column=2, end_row=row, end_column=width + 1)
    cell = ws.cell(row, 2, text)
    cell.data_type = "s"
    cell.font = Font(name="Calibri", size=14 if title else 11, bold=title, color=GREEN)
    cell.alignment = Alignment(vertical="center", indent=1, wrap_text=True)
    cell.fill = PatternFill("solid", fgColor="D9EFEB" if title else "F3F8F7")
    ws.row_dimensions[row].height = 32 if title else 26


def sheet(book, name, title, note, widths):
    ws = book.create_sheet(name)
    ws.sheet_view.showGridLines = False
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.tabColor = GREEN
    for i, width in enumerate([2, *widths], 1):
        ws.column_dimensions[get_column_letter(i)].width = width
    band(ws, 2, title, len(widths), True)
    band(ws, 3, note, len(widths))
    return ws


def table(book, name, note, columns, widths, rows, scores=()):
    ws = sheet(book, name, name, note, widths)
    write(ws, 5, columns, header=True)
    ws.freeze_panes = "E6" if columns[1] == "Тип дня" else "D6"
    ws.print_title_rows = "5:5"
    for index, values in enumerate(rows, 6):
        write(ws, index, values, scores=scores)
    if rows:
        ws.auto_filter.ref = f"B5:{get_column_letter(len(columns)+1)}{ws.max_row}"
    else:
        band(ws, 6, "За выбранный период данных нет.", len(columns))


TIME_COLORS = {
    "Нет журнала": ("EBEEF2", "495563"),
    "Выше ориентира": ("FFDCDC", "A51B28"),
    "На уровне ориентира": ("D5F5E3", "12613D"),
    "Ниже ориентира": ("DBEAFE", "1E487C"),
    "Нет рабочих дней": ("EBEEF2", "495563"),
}


def work_type_sheet(book, types, day_types, start, end):
    totals = defaultdict(Counter)
    for work in types.values():
        for name, hours in work.items():
            totals[name].update(hours)
    names = sorted(totals, key=lambda name: (-sum(totals[name].values()), name))
    widths = [33] + [15, 15, 15] * len(names) + [21, 21, 21, 21, 21, 28]
    ws = sheet(
        book, "Виды работ", "Виды работ · часы по педагогам",
        f"Ориентир для сравнения — {WEEKLY_REFERENCE} ч в неделю, {str(HOURS_PER_DAY).replace('.', ',')} ч за будний день с завершённым журналом. Это расчётная величина без учёта индивидуального договора. Итог включает часы в других местах.",
        widths,
    )
    if not names:
        band(ws, 5, "За выбранный период нет записей о видах работ.", len(widths))
        return
    ws.freeze_panes = "C7"
    ws.print_title_rows = "5:6"
    ws.print_title_cols = "A:B"
    ws.page_setup.fitToWidth = 0
    write(ws, 5, ["Код педагога"], header=True)
    ws.merge_cells("B5:B6")
    for index, name in enumerate(names):
        column = 3 + 3 * index
        write(ws, 5, [name], header=True, start=column)
        ws.merge_cells(start_row=5, end_row=5, start_column=column, end_column=column + 2)
        write(ws, 6, ["В школе", "Дома", "Итого"], header=True, start=column)
        if index % 2:
            ws.cell(5, column).fill = PatternFill("solid", fgColor="23796E")
        for col in range(column, column + 3):
            cell = ws.cell(6, col)
            cell.fill = PatternFill("solid", fgColor="B9E0D9" if col == column + 2 else "D9EFEB")
            cell.font = Font(name="Calibri", size=10, bold=True, color=GREEN)
    first = 3 + 3 * len(names)
    write(ws, 5, ["Все виды работ за период"], header=True, start=first)
    ws.merge_cells(start_row=5, end_row=5, start_column=first, end_column=first + 5)
    write(ws, 6, ["Итого, ч", "Ориентир, ч", "Отклонение, ч", "Отклонение, %", "Пропущено дней", "Оценка нагрузки"],
          header=True, start=first)
    ws.row_dimensions[5].height = 36
    ws.row_dimensions[6].height = 32
    band(ws, 4, f'Отклонение = итог − ориентир. Процент рассчитан от ориентира. Исключённые типы дней — {", ".join(EXCLUDED_DAY_TYPES)}. Пропуски — будни без завершённого журнала. По школе они суммируются по педагогам.', len(widths))

    # Count weekdays without iterating over every calendar date for each teacher.
    dates = [day for day, _ in day_types]
    start = start or min(dates)
    end = end or max(dates)
    weeks, remainder = divmod((end - start).days + 1, 7)
    weekdays = weeks * len(WORKDAYS) + sum(
        (start.weekday() + i) % 7 in WORKDAYS for i in range(remainder)
    )
    recorded = Counter()
    references = Counter()
    for (day, key), kind in day_types.items():
        if day.weekday() in WORKDAYS:
            recorded[key] += 1
            references[key] += reference_hours(day, kind)

    def write_hours(row, key, work, reference, missing, total=False):
        values = [key]
        actual = Decimal(0)
        for name in names:
            hours = work.get(name, Counter())
            subtotal = sum(hours.values())
            actual += Decimal(str(subtotal))
            values.extend([hours["school"], hours["home"], subtotal])
        comparison = time_comparison(actual, reference)
        values.extend([*comparison[:-1], missing, comparison[-1]])
        write(ws, row, values)
        for col in range(2, first + 5):
            cell = ws.cell(row, col)
            if 2 < col < first + 4:
                cell.number_format = "0.00"
            if total or col == first or (2 < col < first and col % 3 == 2):
                cell.font = Font(name="Calibri", size=10, bold=True, color=GREEN)
                cell.fill = PatternFill("solid", fgColor="B9E0D9" if total else "E0F1EE")
        ws.cell(row, first + 2).number_format = "+0.00;-0.00;0.00"
        ws.cell(row, first + 3).number_format = "+0.00%;-0.00%;0.00%"
        state = ws.cell(row, first + 5)
        shade(state, state.value, TIME_COLORS)

    school_reference = Decimal(0)
    school_missing = 0
    for row, (key, work) in enumerate(sorted(types.items()), 7):
        reference = references[key]
        missing = weekdays - recorded[key]
        school_reference += reference
        school_missing += missing
        write_hours(row, key, work, reference, missing)
    write_hours(7 + len(types), "Итого по выборке", totals, school_reference, school_missing, total=True)


def week(day):
    return day - timedelta(days=day.weekday())


@dataclass
class ReportForm:
    day: date
    key: str
    consent: str
    version: str
    first: date
    last: date
    answers: dict
    scores: dict
    scores_by_code: dict
    status: str = "Отправлена"

    def cells(self, titles):
        average = float(mean(self.scores.values())) if self.scores else None
        return [*(self.answers.get(title) for title in titles), average]


LOAD_COLORS = {
    "Низкая нагрузка": ("D5F5E3", "12613D"),
    "Умеренная нагрузка": ("FFF0BD", "824800"),
    "Высокая нагрузка": ("FFDCDC", "A51B28"),
    "Мало данных для оценки": ("EBEEF2", "495563"),
}


def assessment(average, count):
    if count < MIN_ANSWERS or average is None:
        return "Мало данных для оценки"
    if average < LOW_THRESHOLD:
        return "Низкая нагрузка"
    return "Умеренная нагрузка" if average < HIGH_THRESHOLD else "Высокая нагрузка"


def shade(cell, state, palette=LOAD_COLORS):
    background, foreground = palette[state]
    cell.fill = PatternFill("solid", fgColor=background)
    cell.font = Font(name="Calibri", size=10, bold=True, color=foreground)


def teacher_matrix(ws, row, name, forms, titles, directions):
    headers = ["Код педагога", "Анкет", *titles, "Балл нагрузки", "Оценка нагрузки"]
    band(ws, row, name + " анкеты · средние оценки за период", len(headers), True)
    write(ws, row + 1, headers, header=True)
    ws.row_dimensions[row + 1].height = 68
    row += 2
    by_teacher = defaultdict(list)
    for form in forms:
        by_teacher[form.key].append(form)
    for key, entries in sorted(by_teacher.items()):
        cells = [key, len(entries)]
        colors = {}
        loads = []
        lines = 1
        for title, scale in titles.items():
            if not scale:
                choices = Counter(f.answers[title] for f in entries if title in f.answers)
                cells.append("\n".join(f"{v} × {n}" for v, n in choices.most_common()) or None)
                lines = max(lines, sum(1 + len(str(v)) // 16 for v in choices))
                continue
            values = [f.scores[title] for f in entries if title in f.scores]
            avg = float(mean(values)) if values else None
            cells.append(avg)
            direction = directions.get(title)
            if avg is None or not direction:
                continue
            load = REVERSE_SCORE_SUM - avg if direction == -1 else avg
            colors[len(cells) + 1] = assessment(load, len(values))
            if len(values) >= MIN_ANSWERS:
                loads.append(load)
        score = float(mean(loads)) if loads else None
        state = assessment(score, len(entries))
        write(ws, row, [*cells, score, state])
        ws.row_dimensions[row].height = max(34, 16 * lines)
        for column, color in colors.items():
            shade(ws.cell(row, column), color)
        shade(ws.cell(row, len(headers) + 1), state)
        row += 1
    return row + 1


def weekly_result(workload, state):
    missing = "Мало данных для оценки"
    if state == missing or workload in ("Нет журнала", "Нет рабочих дней"):
        return missing, missing
    over = workload == "Выше ориентира"
    if state == "Высокая нагрузка":
        return ("Высокая нагрузка по часам и анкетам" if over
                else "Высокая нагрузка по анкетам без превышения часов"), state
    if over:
        level = "умеренная" if state == "Умеренная нагрузка" else "низкая"
        return f"Часы выше ориентира, по анкетам нагрузка {level}", "Умеренная нагрузка"
    return f"{state} по анкетам без превышения часов", state


def summary(book, school, period, days, groups, labels, directions, day_types):
    width = max(15, 4 + max(map(len, labels.values())))
    widths = [32, 21] + [21] * (width - 2)
    for titles in labels.values():
        for i, scale in enumerate(titles.values(), 2):
            if not scale:
                widths[i] = 32
        widths[len(titles) + 3] = 32
    widths[8], widths[13], widths[14] = 32, 32, 44
    ws = sheet(
        book,
        "Сводка",
        "Нагрузка и самочувствие педагогов",
        f"{school}   •   {period}",
        widths,
    )
    ws.freeze_panes = "C4"
    hours = Counter()
    weeks = defaultdict(Counter)
    counts = Counter()
    references = Counter()
    for (day, key), values in days.items():
        references[key, week(day)] += reference_hours(day, day_types[day, key])
        hours.update(values)
        weeks[key, week(day)].update(values)
        counts[key, week(day)] += 1
    respondents = {form.key for group in groups.values() for form in group}
    write(
        ws,
        5,
        [
            "Дней по журналам", *HOURS, "Ответили педагогов",
            "Ежедневных\nанкет, шт.", "Еженедельных\nанкет, шт.", "Ежемесячных\nанкет, шт.",
        ],
        header=True,
    )
    write(
        ws,
        6,
        [
            len(days),
            *hours_row(hours if days else None),
            len(respondents),
            *(len(groups[c]) for c in CADENCES),
        ],
    )
    band(
        ws,
        7,
        "Учитываются завершённые журналы и выбранные анкеты. Один день работы одного педагога считается один раз.",
        11,
    )
    if not days and not respondents:
        band(ws, 9, "За выбранный период нет завершённых журналов и выбранных анкет.", 11)
        return
    band(ws, 9, "Рабочее время и средние ежедневные оценки по неделям", width, True)
    write(
        ws,
        10,
        [
            "Код педагога",
            "Неделя с понедельника",
            "Дней по журналам",
            "Всего, ч",
            "Дома, ч",
            "Часов на день журнала",
            "Отклонение, ч",
            "Отклонение, %",
            "Оценка нагрузки",
            "Анкет",
            "Усталость",
            "Стресс",
            "Истощение",
            "Оценка состояния",
            "Итог",
        ],
        header=True,
    )
    answers = defaultdict(list)
    for form in groups["daily"]:
        answers[form.key, week(form.day)].append(form.scores_by_code)
    row = 11
    for key, monday in sorted(weeks.keys() | answers.keys()):
        count = counts[key, monday]
        total, _, home, _ = hours_row(weeks.get((key, monday)))
        _, _, delta, ratio, workload = time_comparison(total, references[key, monday])
        forms = answers[key, monday]
        averages = []
        counts_by_scale = []
        for code in ("fatigue_score", "stress_score", "emotional_exhaustion_today"):
            values = [form[code] for form in forms if form.get(code) is not None]
            counts_by_scale.append(len(values))
            averages.append(float(mean(values)) if values else None)
        state = assessment(
            mean(averages) if min(counts_by_scale) else None,
            min(counts_by_scale),
        )
        result, color = weekly_result(workload, state)
        write(
            ws,
            row,
            [
                key, monday, count, total, home, total / count if count else None,
                delta, ratio, workload, len(forms), *averages, state, result,
            ],
        )
        ws.row_dimensions[row].height = 38
        ws.cell(row, 8).number_format = "+0.00;-0.00;0.00"
        ws.cell(row, 9).number_format = "+0.00%;-0.00%;0.00%"
        shade(ws.cell(row, 10), workload, TIME_COLORS)
        shade(ws.cell(row, 15), state)
        shade(ws.cell(row, 16), color)
        for col, avg, n in zip((12, 13, 14), averages, counts_by_scale):
            if avg is not None:
                shade(ws.cell(row, col), assessment(avg, n))
        row += 1
    band(ws, row, f"Итог учитывает превышение ориентира и среднюю оценку усталости, стресса и истощения. Ориентир — {str(HOURS_PER_DAY).replace('.', ',')} ч за заполненный будний день с теми же исключениями, что на листе «Виды работ».", width)
    band(ws, row + 1, f"Вопросы показывают исходные средние. Для балла нагрузки нужны хотя бы {MIN_ANSWERS} ответа педагога на вопрос. Восстановление, поддержка и другие ресурсы учитываются как {REVERSE_SCORE_SUM} минус оценка.", width)
    band(
        ws, row + 2,
        f"Зелёный — низкая нагрузка (ниже {LOW_THRESHOLD}), "
        f"жёлтый — умеренная (от {LOW_THRESHOLD} включительно до {HIGH_THRESHOLD} исключительно), "
        f"красный — высокая ({HIGH_THRESHOLD} и выше). Серый — мало данных. Пропуски не учитываются.",
        width,
    )
    row += 4
    for cadence, name in CADENCES.items():
        if groups[cadence]:
            row = teacher_matrix(ws, row, name, groups[cadence], labels[cadence], directions[cadence])


STATUS_LABELS = {"approved": "Отправлена", "draft": "Черновик", "deactivated": "Деактивирована", "withdrawn": "Отозвана"}


def _answer_label(question, value):
    options = question.settings_jsonb.get("options", [])
    return next((o.get("label", value) for o in options if o["value"] == value), value)


def _local_time(value):
    if value is None:
        return None
    # SQLite stores the UTC timestamps without an offset.
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(ZoneInfo(APP_TIMEZONE)).strftime("%d.%m.%Y %H:%M:%S")


def answer_table(responses):
    """One record per form. Only the public questions of the selected versions are exported."""
    first = ["Время отправки", "Код педагога", "Дата анкеты", "Тип анкеты", "Версия", "Согласие дано"]
    last = ["Время согласия", "Статус"]
    kinds = {"daily": "Ежедневная", "weekly": "Еженедельная", "monthly": "Ежемесячная"}
    questions = {cadence: {} for cadence in CADENCES}
    seen = set()
    records = []

    def heading(title):
        title = title.strip()
        return "Вопрос · " + title if title in first or title in last else title

    for r in responses:
        titles = questions[r.cadence]
        if r.template_id not in seen:
            seen.add(r.template_id)
            for q in r.template.definition_jsonb.get("questions", []):
                if q["type"] != SurveyQuestionType.LONG_TEXT:
                    titles[heading(q["title"])] = None
        key = pseudo(r.teacher_id)
        row = {
            "Время отправки": _local_time(r.approved_at),
            "Код педагога": key,
            "Дата анкеты": r.assessment_date.strftime("%d.%m.%Y"),
            "Тип анкеты": kinds[r.cadence],
            "Версия": r.template.version,
            "Согласие дано": "Да" if r.consent_given else "Нет",
            "Время согласия": _local_time(r.consented_at),
            "Статус": STATUS_LABELS[r.status],
        }
        for answer in r.answers:
            question = answer.question
            if question.type == SurveyQuestionType.LONG_TEXT:
                continue
            name = heading(question.title)
            titles[name] = None
            row[name] = _answer_label(question, answer.value_jsonb)
        records.append(row)
    columns = [*first, *dict.fromkeys(title for group in questions.values() for title in group), *last]
    return columns, [{name: row.get(name) for name in columns} for row in records]


def build_report(db, school_id, start, end, responses, *, teacher_id=None, survey_code=None, status=None):
    filtered_forms = survey_code is not None or status is not None
    teacher_ids = {teacher_id} if teacher_id is not None else None
    if filtered_forms:
        teacher_ids = {response.teacher_id for response in responses}
    days, types, day_types = work_days(db, school_id, start, end, teacher_ids)
    status_label = STATUS_LABELS[status or "approved"]
    groups = {c: [] for c in CADENCES}
    labels = {c: {} for c in CADENCES}
    directions = {c: {} for c in CADENCES}
    registry = []
    seen_templates = set()
    for response in responses:
        key = pseudo(response.teacher_id)
        titles = labels[response.cadence]
        template = response.template
        # Include optional questions even when nobody answered them in this period.
        if template.id not in seen_templates:
            seen_templates.add(template.id)
            for question in template.definition_jsonb.get("questions", []):
                if question["type"] != SurveyQuestionType.LONG_TEXT:
                    title = question["title"].strip()
                    scale = question["type"] == SurveyQuestionType.INTEGER_SCALE
                    titles[title] = titles.get(title, False) or scale
        answers = {}
        scores = {}
        scores_by_code = {}
        for answer in sorted(response.answers, key=lambda a: a.question.position):
            q = answer.question
            if q.type == SurveyQuestionType.LONG_TEXT:
                continue
            scale = q.type == SurveyQuestionType.INTEGER_SCALE
            title = q.title.strip()
            titles[title] = titles.get(title, False) or scale
            value = answer.value_jsonb
            if value is None:
                continue
            if scale:
                # Unknown or conflicting scale directions stay visible without a rating.
                direction = -1 if q.code in RESOURCE_CODES else int(q.code in LOAD_CODES)
                mapping = directions[response.cadence]
                if mapping.setdefault(title, direction) != direction:
                    mapping[title] = 0
                scores[title] = value
                scores_by_code[q.code] = value
            else:
                value = _answer_label(q, value)
            answers[title] = value
        consent = "Да" if response.consent_given else "Нет"
        groups[response.cadence].append(
            ReportForm(
                response.assessment_date, key, consent, template.version,
                response.period_start, response.period_end, answers, scores, scores_by_code, status_label,
            )
        )
        registry.append(
            [
                response.assessment_date,
                key,
                CADENCES[response.cadence],
                response.period_start,
                response.period_end,
                response.template.code,
                response.template.version,
                response.id,
                consent,
                response.consented_at.isoformat() if response.consented_at else None,
                status_label,
            ]
        )

    book = Workbook()
    book.remove(book.active)
    period = " ".join(filter(None, [start and f"с {start:%d.%m.%Y}", end and f"по {end:%d.%m.%Y}"]))
    school = db.get(SchoolModel, school_id).name
    scope = [period or "Все даты", f"Статус «{status_label}»"]
    if teacher_id:
        scope.append(f"Педагог {pseudo(teacher_id)}")
    if survey_code:
        scope.append(responses[0].template.title if responses else survey_code)
    summary(book, school, "   •   ".join(scope), days, groups, labels, directions, day_types)
    by_teacher = defaultdict(dict)
    for (day, key), hours in days.items():
        by_teacher[key][day] = hours
    for cadence, name in CADENCES.items():
        if survey_code is not None and not groups[cadence]:
            continue
        date_label = "Дата" if cadence == "daily" else "Дата анкеты"
        columns = [date_label, "Код педагога", "Школа", "Согласие", "Версия опроса"]
        widths = [16, 30, 36, 18, 18]
        rows = []
        if cadence == "daily":
            columns.insert(1, "Тип дня")
            widths.insert(1, 21)
            columns += [*HOURS, "Статус анкеты"]
            widths += [13] * 4 + [22]
            note = "Тип дня берётся из журнала. Без отметки «Учебный день» или «Выходной» суббота и воскресенье считаются выходными."
            seen = set()
            for form in groups[cadence]:
                pair = form.day, form.key
                hours = days.get(pair) if pair not in seen else None
                seen.add(pair)
                rows.append(
                    [
                        form.day,
                        day_label(form.day, day_types.get(pair)),
                        form.key,
                        school,
                        form.consent,
                        form.version,
                        *hours_row(hours),
                        form.status,
                        *form.cells(labels[cadence]),
                    ]
                )
            missing_forms = set() if filtered_forms else days.keys() - seen
            for day, key in missing_forms:
                rows.append(
                    [
                        day,
                        day_label(day, day_types.get((day, key))),
                        key,
                        school,
                        "Нет анкеты",
                        None,
                        *hours_row(days[day, key]),
                        "Нет",
                        *([None] * (len(labels[cadence]) + 1)),
                    ]
                )
            rows.sort(key=lambda row: (row[0], row[2]))
        else:
            columns += ["Начало периода", "Конец периода", "Дней по журналам", *HOURS, "Статус анкеты"]
            widths += [18, 18, 15] + [13] * 4 + [22]
            note = "Часы педагога за период анкеты в пределах выбранных дат. В расчёт входят только завершённые журналы."
            for form in groups[cadence]:
                first, last = form.first, form.last
                hours = Counter()
                count = 0
                for offset in range((last - first).days + 1):
                    work = by_teacher[form.key].get(first + timedelta(days=offset))
                    if work is not None:
                        hours.update(work)
                        count += 1
                rows.append(
                    [
                        form.day,
                        form.key,
                        school,
                        form.consent,
                        form.version,
                        first,
                        last,
                        count,
                        *hours_row(hours if count else None),
                        form.status,
                        *form.cells(labels[cadence]),
                    ]
                )
        scores = []
        for title, scale in labels[cadence].items():
            if scale:
                scores.append(len(columns) + 2)
            columns.append(title)
            widths.append(19 if scale else 34)
        columns.append("Средний балл")
        widths.append(18)
        note += " Средний балл рассчитан только по заполненным шкалам каждой анкеты."
        table(book, name, note, columns, widths, rows, scores)
    work_type_sheet(book, types, day_types, start, end)
    table(
        book,
        "Реестр анкет",
        "Педагоги обозначены псевдонимами. Выгрузка от "
        + datetime.now(timezone.utc).strftime("%d.%m.%Y %H:%M UTC"),
        [
            "Дата анкеты",
            "Код педагога",
            "Анкеты",
            "Начало периода",
            "Конец периода",
            "Код анкеты",
            "Версия",
            "Идентификатор ответа",
            "Согласие",
            "Дата согласия",
            "Статус анкеты",
        ],
        [16, 30, 20, 16, 16, 26, 13, 43, 14, 38, 22],
        registry,
    )
    output = BytesIO()
    book.save(output)
    output.seek(0)
    return output

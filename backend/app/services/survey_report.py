"""School Excel report. Link work and approved surveys only by profile and date."""

from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from io import BytesIO
from statistics import mean

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from sqlalchemy.orm import selectinload

from app.core.enum import DailyLogStatus, SurveyQuestionType
from app.models.organization import SchoolModel
from app.models.teacher import TeacherModel
from app.models.workload import ActualWorkEntryModel, DailyWorkLogModel
from app.services.workload_analytic_service import pseudo

CADENCES = {"daily": "Ежедневные", "weekly": "Еженедельные", "monthly": "Ежемесячные"}
LOCATIONS = ("school", "home", "other")
HOURS = ["Всего, ч", "В школе, ч", "Дома, ч", "Другое, ч"]
GREEN = "145C53"
PALETTE = ("D9EFEB", "ABDAD2", "6DB6A9", "2B8276", GREEN)


def work_days(db, school_id, start, end):
    log = DailyWorkLogModel
    query = (
        db.query(log)
        .join(TeacherModel, TeacherModel.id == log.teacher_id)
        .filter(TeacherModel.school_id == school_id, log.status == DailyLogStatus.COMPLETED)
    )
    if start:
        query = query.filter(log.work_date >= start)
    if end:
        query = query.filter(log.work_date <= end)
    days = {}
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
    return days, types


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
    ws.freeze_panes = "D6"
    ws.print_title_rows = "5:5"
    for index, values in enumerate(rows, 6):
        write(ws, index, values, scores=scores)
    if rows:
        ws.auto_filter.ref = f"B5:{get_column_letter(len(columns)+1)}{ws.max_row}"
    else:
        band(ws, 6, "За выбранный период данных нет.", len(columns))


def work_type_sheet(book, types):
    totals = defaultdict(Counter)
    for work in types.values():
        for name, hours in work.items():
            totals[name].update(hours)
    names = sorted(totals, key=lambda name: (-sum(totals[name].values()), name))
    widths = [33] + [15, 15, 15] * max(1, len(names))
    ws = sheet(
        book, "Виды работ", "Виды работ · часы по педагогам",
        "Завершённые журналы за период. В «Итого» входят и часы с местом работы «Другое».",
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
        start = 3 + 3 * index
        write(ws, 5, [name], header=True, start=start)
        ws.merge_cells(start_row=5, end_row=5, start_column=start, end_column=start + 2)
        write(ws, 6, ["В школе", "Дома", "Итого"], header=True, start=start)
        if index % 2:
            ws.cell(5, start).fill = PatternFill("solid", fgColor="23796E")
        for col in range(start, start + 3):
            cell = ws.cell(6, col)
            cell.fill = PatternFill("solid", fgColor="B9E0D9" if col == start + 2 else "D9EFEB")
            cell.font = Font(name="Calibri", size=10, bold=True, color=GREEN)
    ws.row_dimensions[5].height = 36
    ws.row_dimensions[6].height = 25

    def write_hours(row, key, work, total=False):
        values = [key]
        for name in names:
            hours = work.get(name, Counter())
            values.extend([hours["school"], hours["home"], sum(hours.values())])
        write(ws, row, values)
        for col in range(2, len(values) + 2):
            cell = ws.cell(row, col)
            if col > 2:
                cell.number_format = "0.00"
            if total or (col > 2 and col % 3 == 2):
                cell.font = Font(name="Calibri", size=10, bold=True, color=GREEN)
                cell.fill = PatternFill("solid", fgColor="B9E0D9" if total else "E0F1EE")

    for row, (key, work) in enumerate(sorted(types.items()), 7):
        write_hours(row, key, work)
    write_hours(7 + len(types), "Итого по школе", totals, total=True)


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

    def cells(self, titles):
        average = float(mean(self.scores.values())) if self.scores else None
        return [*(self.answers.get(title) for title in titles), average]


MIN_ANSWERS = 3
LOW_THRESHOLD = 3
HIGH_THRESHOLD = 4

RESOURCE_CODES = {
    "recovery_capacity", "control_over_tasks", "weekend_recovery", "work_satisfaction",
    "colleague_support", "meaning_of_work", "professional_effectiveness",
    "work_life_balance", "autonomy", "support_resources",
}
LOAD_CODES = {
    "fatigue_score", "stress_score", "emotional_exhaustion_today", "workload_perception",
    "fatigue_frequency", "emotional_drain_frequency", "work_thoughts_after_hours",
    "sleep_disruption", "unplanned_tasks", "persistent_exhaustion", "morning_dread",
    "emotional_distance", "irritability",
}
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


def shade(cell, state):
    background, foreground = LOAD_COLORS[state]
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
            load = 6 - avg if direction == -1 else avg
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


def summary(book, school, period, days, groups, labels, directions):
    width = max(11, 4 + max(map(len, labels.values())))
    widths = [32, 21] + [21] * (width - 2)
    for titles in labels.values():
        for i, scale in enumerate(titles.values(), 2):
            if not scale:
                widths[i] = 32
        widths[len(titles) + 3] = 32
    widths[10] = 32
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
    for (day, key), values in days.items():
        hours.update(values)
        weeks[key, week(day)].update(values)
        counts[key, week(day)] += 1
    respondents = {form.key for group in groups.values() for form in group}
    heading = "Оценка нагрузки"
    write(
        ws, 5, ["Дней по журналам", *HOURS, "Ответили педагогов", *CADENCES.values()], header=True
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
        "Учитываются завершённые журналы и отправленные анкеты. Один день работы одного педагога считается один раз.",
        11,
    )
    if not days and not respondents:
        band(ws, 9, "За выбранный период нет завершённых журналов и отправленных анкет.", 11)
        return
    band(ws, 9, "Рабочее время и средние ежедневные оценки по неделям", 11, True)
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
            "Анкет",
            "Усталость",
            "Стресс",
            "Истощение",
            heading,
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
        write(
            ws,
            row,
            [
                key, monday, count, total, home, total / count if count else None,
                len(forms), *averages, state,
            ],
        )
        shade(ws.cell(row, 12), state)
        for col, avg, n in zip((9, 10, 11), averages, counts_by_scale):
            if avg is not None:
                shade(ws.cell(row, col), assessment(avg, n))
        row += 1
    band(ws, row, "Нагрузка за неделю отражает самооценку усталости, стресса и истощения. Часы работы показаны отдельно.", width)
    band(ws, row + 1, f"Вопросы показывают исходные средние. Для балла нагрузки нужны хотя бы {MIN_ANSWERS} ответа педагога на вопрос. Восстановление, поддержка и другие ресурсы учитываются как 6 минус оценка.", width)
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


def build_report(db, school_id, start, end, responses):
    days, types = work_days(db, school_id, start, end)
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
                options = {
                    o["value"]: o.get("label", o["value"])
                    for o in q.settings_jsonb.get("options", [])
                }
                value = options.get(value, value)
            answers[title] = value
        consent = "Да" if response.consent_given else "Нет"
        groups[response.cadence].append(
            ReportForm(
                response.assessment_date, key, consent, template.version,
                response.period_start, response.period_end, answers, scores, scores_by_code,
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
            ]
        )

    book = Workbook()
    book.remove(book.active)
    period = " ".join(filter(None, [start and f"с {start:%d.%m.%Y}", end and f"по {end:%d.%m.%Y}"]))
    school = db.get(SchoolModel, school_id).name
    summary(book, school, period or "Все даты", days, groups, labels, directions)
    by_teacher = defaultdict(dict)
    for (day, key), hours in days.items():
        by_teacher[key][day] = hours
    for cadence, name in CADENCES.items():
        date_label = "Дата" if cadence == "daily" else "Дата анкеты"
        columns = [date_label, "Код педагога", "Школа", "Согласие", "Версия опроса"]
        widths = [16, 30, 36, 18, 18]
        rows = []
        if cadence == "daily":
            columns += [*HOURS, "Анкета"]
            widths += [13] * 4 + [17]
            note = "Завершённые журналы и отправленные анкеты по дням. Пустое поле означает отсутствие данных. Часы за день указаны один раз."
            seen = set()
            for form in groups[cadence]:
                pair = form.day, form.key
                hours = days.get(pair) if pair not in seen else None
                seen.add(pair)
                rows.append(
                    [
                        form.day,
                        form.key,
                        school,
                        form.consent,
                        form.version,
                        *hours_row(hours),
                        "Отправлена",
                        *form.cells(labels[cadence]),
                    ]
                )
            for day, key in days.keys() - seen:
                rows.append(
                    [
                        day,
                        key,
                        school,
                        "Нет анкеты",
                        None,
                        *hours_row(days[day, key]),
                        "Нет",
                        *([None] * (len(labels[cadence]) + 1)),
                    ]
                )
            rows.sort(key=lambda row: row[:2])
        else:
            columns += ["Начало периода", "Конец периода", "Дней по журналам", *HOURS]
            widths += [18, 18, 15] + [13] * 4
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
    work_type_sheet(book, types)
    table(
        book,
        "Реестр",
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
        ],
        [16, 30, 20, 16, 16, 26, 13, 43, 14, 38],
        registry,
    )
    output = BytesIO()
    book.save(output)
    output.seek(0)
    return output

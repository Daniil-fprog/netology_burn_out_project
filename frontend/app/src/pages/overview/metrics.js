import dayjs from 'dayjs';

export const iso = (date) => date.format('YYYY-MM-DD');
const isWeekend = (date) => dayjs(date).isoWeekday() > 5;
const sum = (items, read) => items.reduce((total, item) => total + Number(read(item)), 0);
const share = (value, total) => total ? value / total : null;

export function periodLabel({ dateFrom, dateTo }) {
  const from = dayjs(dateFrom);
  const to = dayjs(dateTo);
  if (dateFrom === dateTo) return from.format('D MMM YYYY');
  const format = from.isSame(to, 'year') ? 'D MMM' : 'D MMM YYYY';
  return from.format(format) + ' – ' + to.format('D MMM YYYY');
}

export function periods(today, unit, offset = 0) {
  const week = unit === 'week';
  const size = unit === 'quarter' ? 3 : 1;
  const step = week ? 'week' : 'month';
  const start = week ? today.startOf('isoWeek') : today.startOf('month').subtract(today.month() % size, 'month');
  const first = start.add(size * offset, step);
  const last = offset ? first.add(size, step).subtract(1, 'day') : today.startOf('day');
  const before = first.subtract(size, step);
  const elapsed = before.add(last.diff(first, 'day'), 'day');
  const complete = last.add(1, 'day').isSame(first.add(size, step), 'day');
  const through = complete || !elapsed.isBefore(first) ? first.subtract(1, 'day') : elapsed;
  return {
    current: { dateFrom: iso(first), dateTo: iso(last) },
    previous: { dateFrom: iso(before), dateTo: iso(through) },
  };
}

export function weekDays(monday, today, startedOn, rows = []) {
  return Array.from({ length: 7 }, (_, i) => {
    const day = dayjs(monday).add(i, 'day');
    const date = iso(day);
    const future = day.isAfter(today, 'day');
    const disabled = future || Boolean(startedOn && date < startedOn);
    return { day, date, future, disabled, row: disabled ? undefined : rows.find((r) => r.work_date === date) };
  });
}

export function calendarDays(month, today, startedOn, rows) {
  const records = new Map(rows.map((row) => [row.work_date, row.actual.status]));
  return Array.from({ length: month.daysInMonth() }, (_, index) => {
    const day = month.date(index + 1);
    const date = iso(day);
    const status = records.get(date);
    const disabled = date > iso(today) || Boolean(startedOn && date < startedOn);
    const missing = !disabled && date < iso(today) && !isWeekend(date) && !status;
    return { date, status, disabled, missing };
  });
}

export async function loadJournalPages(read) {
  const rows = [];
  for (let page = 1; ; page++) {
    const { items, total } = await read(page);
    for (const { teacher_id, work_date, actual } of items) {
      rows.push({
        teacher_id, work_date, status: actual.status,
        hours: Number(actual.total_hours), home: Number(actual.at_home_hours),
      });
    }
    if (rows.length >= total) return rows;
    if (!items.length) throw new Error('Не все страницы журнала получены');
  }
}

export function schoolSummary(rows, responses) {
  const progress = new Map();
  const byDate = new Map();
  const cadences = ['daily', 'weekly', 'monthly'];
  for (const { teacher_id, expected, by_cadence, completed } of responses) {
    progress.set(teacher_id, {
      id: teacher_id, expectedDays: expected.daily, days: 0, weekend: 0,
      expectedSurveys: sum(cadences, (key) => expected[key]),
      surveys: sum(cadences, (key) => Math.min(expected[key], by_cadence[key])),
      sent: completed, records: 0,
    });
  }
  for (const { teacher_id, work_date, status, hours, home } of rows) {
    const person = progress.get(teacher_id) ?? {
      id: teacher_id, expectedDays: 0, days: 0, weekend: 0,
      expectedSurveys: 0, surveys: 0, sent: 0, records: 0,
    };
    person.records++;
    if (isWeekend(work_date)) person.weekend += hours;
    else if (status === 'completed') person.days++;
    progress.set(teacher_id, person);
    const point = byDate.get(work_date) ?? { hours: 0, home: 0 };
    point.hours += hours;
    point.home += home;
    byDate.set(work_date, point);
  }
  const people = [...progress.values()].filter((p) => p.expectedDays || p.expectedSurveys || p.sent || p.records);
  const hours = rows.length ? sum(rows, (r) => r.hours) : null;
  const logged = people.filter((p) => p.records).length;
  const days = sum(people, (p) => Math.min(p.days, p.expectedDays));
  const expectedDays = sum(people, (p) => p.expectedDays);
  const surveys = sum(people, (p) => p.surveys);
  const expectedSurveys = sum(people, (p) => p.expectedSurveys);
  return {
    people, byDate, logged, hours, mean: share(hours, logged), home: share(sum(rows, (r) => r.home), hours),
    days, expectedDays, journals: share(days, expectedDays),
    surveys, expectedSurveys, sent: sum(people, (p) => p.sent), coverage: share(surveys, expectedSurveys),
    weekends: people.filter((p) => p.weekend > 0).sort((a, b) => b.weekend - a.weekend),
  };
}

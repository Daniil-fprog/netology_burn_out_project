import dayjs from 'dayjs';
import { PLACES, sumHours } from './journal.js';

export const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

export function suggestedTemplates(templates, date) {
  const weekday = dayjs(date).day() || 7;
  return templates.filter((template) => template.weekdays?.includes(weekday));
}

export async function lastFilledDay(getPage) {
  for (let page = 1; ; page += 1) {
    const { items, total, page_size: size } = await getPage(page);
    const found = items.find((day) => day.actual.entries.length);
    if (found) return found;
    if (!items.length || page * (size || items.length) >= total || total == null) return null;
  }
}

export function weekPlan({ start, items, today, startedOn, workTypes, occupied }) {
  const records = new Map(items.map((item) => [item.work_date, item]));
  const types = new Set(workTypes.filter((type) => type.is_active).map((type) => type.id));
  return WEEKDAYS.map((weekday, index) => {
    const target = dayjs(start).add(index, 'day');
    const date = target.format('YYYY-MM-DD');
    const source = target.subtract(7, 'day').format('YYYY-MM-DD');
    const rows = (records.get(source)?.actual.entries ?? []).map((entry) => ({
      workTypeId: entry.work_type_id, hours: entry.duration_hours, place: entry.location,
    }));
    const total = sumHours(rows.map((row) => row.hours));
    const issue = date > today ? 'День ещё не наступил'
      : startedOn && date < startedOn ? 'До начала работы в школе'
      : records.has(date) ? 'В журнале уже есть запись'
      : occupied(date) ? 'Есть правки в этой вкладке'
      : startedOn && source < startedOn ? 'Исходная дата до начала работы в школе'
      : !rows.length ? 'На прошлой неделе нет работ'
      : rows.some((row) => !types.has(row.workTypeId)) ? 'Есть архивные работы'
      : total > 24 || rows.some((row) => !Number.isFinite(row.hours) || row.hours <= 0
        || !PLACES.some(({ value }) => value === row.place)) ? 'Проверьте исходную запись'
      : null;
    return { date, source, weekday, rows, total, issue };
  });
}

export function unchangedSelection(selected, fresh) {
  return selected.every(({ date, rows }) => fresh.some((day) => day.date === date
    && !day.issue && JSON.stringify(day.rows) === JSON.stringify(rows)));
}

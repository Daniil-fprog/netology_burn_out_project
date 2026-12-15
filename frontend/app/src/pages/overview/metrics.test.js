import test from 'node:test';
import assert from 'node:assert/strict';
import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek.js';
import { calendarDays, loadJournalPages, periodLabel, periods, schoolSummary, weekDays } from './metrics.js';

dayjs.extend(isoWeek);

const range = (dateFrom, dateTo) => ({ dateFrom, dateTo });

test('текущая неделя сравнивается с теми же днями недели, включая переход года', () => {
  const today = dayjs('2027-01-01T16:00');
  assert.deepEqual(periods(today, 'week'), {
    current: range('2026-12-28', '2027-01-01'),
    previous: range('2026-12-21', '2026-12-25'),
  });
  assert.deepEqual(periods(today, 'week', -1), {
    current: range('2026-12-21', '2026-12-27'),
    previous: range('2026-12-14', '2026-12-20'),
  });
});

test('в понедельник дата в начале недели не повторяется', () => {
  const day = dayjs('2026-12-14');
  const { current, previous } = periods(day, 'week');
  assert.equal(periodLabel(current), day.format('D MMM YYYY'));
  assert.deepEqual(previous, range('2026-12-07', '2026-12-07'));
});

test('в понедельник шесть будущих дней недоступны и не входят в период отчёта', () => {
  const today = dayjs('2026-12-14T15:30');
  const { current } = periods(today, 'week');
  const days = weekDays(current.dateFrom, today, null, [{ work_date: current.dateFrom }]);
  assert.equal(days[0].row.work_date, current.dateTo);
  assert.equal(days.length, 7);
  assert.ok(days.slice(1).every((d) => d.future && d.disabled && !d.row));
  assert.equal(days[6].date, '2026-12-20');
});

test('в прошлой неделе можно открыть пустые дни только после начала работы', () => {
  const days = weekDays('2026-12-28', dayjs('2027-01-04'), '2026-12-30');
  assert.equal(days[6].date, '2027-01-03');
  assert.equal(days.filter((d) => d.disabled).length, 2);
  assert.ok(days.every((d) => !d.future && !d.row));
});

test('длина предыдущего месяца учитывает високосный год и конец периода', () => {
  const today = dayjs('2024-03-30');
  assert.deepEqual(periods(today, 'month').previous, range('2024-02-01', '2024-02-29'));
  assert.deepEqual(periods(today, 'month', -1).previous, range('2024-01-01', '2024-01-31'));
  assert.deepEqual(periods(dayjs('2026-02-28'), 'month').previous, range('2026-01-01', '2026-01-31'));
});

test('кварталы отсчитываются от начала года и до текущего дня', () => {
  const today = dayjs('2026-05-03');
  assert.deepEqual(periods(today, 'quarter'), {
    current: range('2026-04-01', '2026-05-03'),
    previous: range('2026-01-01', '2026-02-02'),
  });
  assert.deepEqual(periods(today, 'quarter', -1), {
    current: range('2026-01-01', '2026-03-31'),
    previous: range('2025-10-01', '2025-12-31'),
  });
});

test('пропуски не включают черновики, выходные, сегодня и дни вне периода работы', () => {
  const today = dayjs('2026-12-15');
  const calendar = calendarDays(today.startOf('month'), today, '2026-12-10', [
    { work_date: '2026-12-11', actual: { status: 'draft' } },
    { work_date: '2026-12-14', actual: { status: 'completed' } },
  ]);
  assert.deepEqual(calendar.filter((d) => d.missing).map((d) => d.date), ['2026-12-10']);
  assert.equal(calendar[8].disabled, true);
  assert.equal(calendar[9].disabled, false);
  assert.equal(calendar[14].disabled, false);
  assert.equal(calendar[15].disabled, true);
});

const journal = (teacher_id, work_date, hours, home, status = 'completed') => ({ teacher_id, work_date, hours, home, status });
const answers = (teacher_id, days, sent) => ({
  teacher_id, expected: { daily: days, weekly: days ? 1 : 0, monthly: 0 },
  by_cadence: { daily: sent, weekly: 0, monthly: 0 }, completed: sent,
});

test('сводка учитывает несколько записей педагога, нулевую нагрузку и дни в архиве', () => {
  const data = schoolSummary([
    journal('a', '2026-12-11', 4, 2), journal('a', '2026-12-12', 2, 0),
    journal('b', '2026-12-11', 2, 1, 'draft'), journal('b', '2026-12-13', 4, 3),
    journal('c', '2026-12-12', 0, 0),
  ], [answers('a', 1, 2), answers('b', 1, 0), answers('c', 0, 0), answers('d', 1, 1), answers('e', 0, 0)]);
  assert.equal(data.hours, 12);
  assert.equal(data.mean, 4);
  assert.equal(data.logged, 3);
  assert.equal(data.home, 0.5);
  assert.equal(data.journals, 1 / 3);
  assert.equal(data.coverage, 2 / 6);
  assert.equal(data.sent, 3);
  assert.equal(data.people.length, 4);
  assert.deepEqual(data.byDate.get('2026-12-11'), { hours: 6, home: 3 });
  assert.deepEqual(data.weekends.map((p) => [p.id, p.weekend]), [['b', 4], ['a', 2]]);
});

test('нет данных, ноль часов и отсутствие ожидаемых дней различаются', () => {
  const missing = schoolSummary([], []);
  for (const field of ['mean', 'hours', 'home', 'journals', 'coverage']) assert.equal(missing[field], null);
  const zero = schoolSummary([journal('a', '2026-12-11', 0, 0)], [answers('a', 1, 0)]);
  assert.equal(zero.mean, 0);
  assert.equal(zero.home, null);
  assert.equal(zero.journals, 1);
  assert.equal(zero.coverage, 0);
});

test('загружаются все страницы без данных об отдельных работах, частичные результаты отклоняются', async () => {
  const read = async (page) => ({
    total: 2, items: [{ teacher_id: String(page), work_date: '2026-12-10',
      actual: { status: 'completed', total_hours: '2.5', at_home_hours: '0.5', entries: [{}] } }],
  });
  const rows = await loadJournalPages(read);
  assert.deepEqual(rows, ['1', '2'].map((id) => journal(id, '2026-12-10', 2.5, 0.5)));
  await assert.rejects(loadJournalPages((page) => page === 1 ? read(1) : { total: 2, items: [] }));
  assert.deepEqual(await loadJournalPages(() => ({ total: 0, items: [] })), []);
});

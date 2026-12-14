import test from 'node:test';
import assert from 'node:assert/strict';
import dayjs from 'dayjs';
import { dateKey, filterKey, filterParams, periodPresets, reportRange, updateParams } from './filters.js';
import { comparisonValues, difference, surveyGroups } from './metrics.js';

test('периоды включают обе границы и весь прошлый месяц', () => {
  const presets = periodPresets(dayjs('2024-03-12'));
  const range = (label) => presets.find(([name]) => name === label).slice(1).map(dateKey);
  assert.deepEqual(range('7 дней'), ['2024-03-06', '2024-03-12']);
  assert.deepEqual(range('90 дней'), ['2023-12-14', '2024-03-12']);
  assert.deepEqual(range('Этот месяц'), ['2024-03-01', '2024-03-12']);
  assert.deepEqual(range('Прошлый месяц'), ['2024-02-01', '2024-02-29']);
  assert.equal(periodPresets(dayjs(), 28)[1][0], '28 дней');
});

test('аналитика принимает 92 дня, пропускает ошибочные даты и слишком длинные периоды', () => {
  const range = (from, to) => reportRange(from, to, [], 92).map(dateKey);
  assert.deepEqual(range('2023-07-01', '2023-09-30'), ['2023-07-01', '2023-09-30']);
  assert.deepEqual(range('2023-07-01', '2023-10-01'), []);
  assert.deepEqual(range('2023-02-29', '2023-03-01'), []);
  assert.deepEqual(range('2023-03-01', '2023-02-28'), []);
  assert.deepEqual(range('2099-01-01', '2099-01-01'), []);
});

test('настройки разных пользователей, школ и разделов не пересекаются', () => {
  const keys = new Set();
  for (const user of [1, 2]) for (const school of ['a', 'b']) {
    for (const section of ['logs', 'surveys', 'analytics']) keys.add(filterKey(user, school, section));
  }
  assert.equal(keys.size, 12);
});

test('прямая ссылка на анкеты имеет приоритет над сохранёнными фильтрами', () => {
  const saved = 'teacher=A&status=approved&size=50';
  const link = new URLSearchParams('from=2023-03-01&to=2023-03-01');
  assert.deepEqual(filterParams('surveys', link, saved), link);
  const restored = filterParams('surveys', new URLSearchParams(), saved);
  assert.equal(restored.toString(), saved);
  const changed = updateParams('surveys', restored, { status: null, page: 3 });
  assert.equal(changed.saved.toString(), 'teacher=A&size=50');
  assert.equal(changed.next.get('page'), '3');
});

test('сброс журналов сохраняет фильтр анкет и выбранную вкладку', () => {
  const active = new URLSearchParams('tab=logs&teacher=A');
  const restored = filterParams('logs', active, 'logs-teacher=B&logs-size=100');
  const result = updateParams('logs', restored, { teacher: null, size: null });
  assert.equal(result.saved.size, 0);
  assert.deepEqual(result.next, active);
});

test('все девять недель сохраняются в хронологическом порядке на любой ширине', () => {
  const weeks = Array.from({ length: 9 }, (_, i) => ({ period_start: dateKey(dayjs('2024-01-01').add(i, 'week')) }));
  const shuffled = [...weeks].reverse();
  for (const size of [3, 5, 7, 10, 14]) {
    const groups = surveyGroups(shuffled, size);
    assert.ok(groups.every((group) => group.length <= size));
    assert.deepEqual(groups.flat(), weeks);
  }
});

test('нулевая длительность учитывается, отсутствующие значения не дают разницы', () => {
  const empty = comparisonValues([]);
  assert.deepEqual(empty, { hours: null, days: null, responses: null, fatigue: null, stress: null });
  const log = comparisonValues([{ workload: { actual_total_hours: 0 }, surveys: [] }]);
  assert.equal(log.hours, 0);
  assert.equal(log.days, 1);
  assert.equal(difference(log.hours, empty.hours), null);
  assert.equal(difference(empty.responses, 3), null);
  assert.equal(difference(log.hours, 3), -3);
  assert.equal(difference(1, 1), 0);
});

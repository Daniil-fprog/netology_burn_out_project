import test from 'node:test';
import assert from 'node:assert/strict';
import dayjs from 'dayjs';
import { dailyPattern, previousRange, summarize } from './insights.js';
import { parseTeacherCsv } from './teacherCsv.js';
import { persistSurvey } from '../surveys/save.js';
import { clearSurveyDrafts, getSurveyDraft, surveyDraftKey, updateSurveyDraft } from '../surveys/drafts.js';

test('сравнение по календарным дням не зависит от времени в границах', () => {
  const before = previousRange([dayjs('2026-01-01T18:00'), dayjs('2026-01-07T08:00')]);
  assert.deepEqual(before.map((day) => day.format('YYYY-MM-DD')), ['2025-12-25', '2025-12-31']);
});

test('сводка отличает пропущенный журнал от нуля и исключает отозванные ответы', () => {
  const row = { workload: null, surveys: ['approved', 'withdrawn'].map((status, index) => ({
    status, cadence: 'daily', answers: { stress_score: index ? 5 : 2 },
  })) };
  assert.deepEqual(summarize([row]), { hours: null, days: 0, responses: 1, fatigue: null, stress: 2 });
  assert.equal(summarize([{ ...row, workload: { actual_total_hours: 0 } }]).hours, 0);
});

test('дни без часов не влияют на среднюю нагрузку по дням недели', () => {
  const rows = [1, 2, 8, 9, 15].map((day, i) => ({
    date: dayjs('2026-12-01').date(day).format('YYYY-MM-DD'),
    workload: i === 4 ? null : { actual_total_hours: i % 2 ? 1 : 3 },
  }));
  assert.deepEqual(dailyPattern(rows), { day: 2, mean: 3, count: 2 });
});

test('импорт распознаёт кавычки и дубликаты в файле и школе', () => {
  const rows = parseTeacherCsv('Код;Предмет\nT1;"Язык; литература"\nT1;История\nT2;Физика', new Set(['T2']));
  assert.equal(rows[0].subject, 'Язык; литература');
  assert.deepEqual(rows.map((row) => row.state), ['ready', 'invalid', 'invalid']);
});

test('черновик привязан к школе и удаляется при выходе', () => {
  const key = (school) => surveyDraftKey(1, school, 'T1', 'daily', '2026-12-14', 1);
  updateSurveyDraft(key('A'), { values: { value: 3 } });
  assert.equal(getSurveyDraft(key('A')).values.value, 3);
  assert.deepEqual(getSurveyDraft(key('B')).values, {});
  clearSurveyDrafts();
  assert.deepEqual(getSurveyDraft(key('A')).values, {});
});

test('анкета с другим периодом не отправляется автоматически', async () => {
  let approved = false;
  await assert.rejects(persistSurvey({
    api: {
      create: async () => ({ id: 1, period_start: '2026-12-15' }),
      setStatus: async () => { approved = true; },
    },
    template: { code: 'daily', version: 1, period: { start: '2026-12-14' } },
    answers: {}, active: () => true, send: true, remember: async () => {},
  }), /другой период/);
  assert.equal(approved, false);
});

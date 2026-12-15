import test from 'node:test';
import assert from 'node:assert/strict';
import { lastFilledDay, suggestedTemplates, unchangedSelection, weekPlan } from './schedule.js';
import { clearWorkloadDrafts, dayStore, journalKey } from './storage.js';

const entry = { work_type_id: 'lessons', duration_hours: 3.75, location: 'school', comment: 'Только для исходного дня' };
const record = (date, entries = [entry]) => ({
  work_date: date, actual: { status: 'completed', entries, comment: 'Заметка о дне' },
});
const makePlan = (patch) => weekPlan({
  start: '2026-12-14', startedOn: '2026-09-01', today: '2026-12-19',
  workTypes: [{ id: 'lessons', is_active: true }, { id: 'other', is_active: false }],
  items: [record('2026-12-07')], occupied: () => false, ...patch,
});

test('копирование ищет предыдущий непустой день по всем страницам до первого совпадения', async () => {
  const pages = [
    [record('2026-12-13', []), record('2026-12-12', [])],
    [record('2026-12-11'), record('2026-12-10')],
  ];
  const previous = await lastFilledDay((page) => ({ items: pages[page - 1], total: 4, page_size: 2 }));
  assert.equal(previous.work_date, '2026-12-11');
  assert.equal(await lastFilledDay(() => ({ items: [], total: 0 })), null);
});

test('несколько шаблонов могут совпадать с днём недели, старые шаблоны остаются без привязки', () => {
  const templates = [{ weekdays: [1, 3] }, {}, { weekdays: [1, 7] }];
  assert.deepEqual(suggestedTemplates(templates, '2026-12-14'), [templates[0], templates[2]]);
  assert.deepEqual(suggestedTemplates(templates, '2026-12-13'), [templates[2]]);
  assert.deepEqual(suggestedTemplates(templates, '2026-12-15'), []);
});

test('повтор разрешает только пустые дни без локальных правок, архивных работ и превышения 24 часов', () => {
  const items = [
    record('2026-12-07'), record('2026-12-08'), record('2026-12-09'), record('2026-12-10', []),
    record('2026-12-11', [{ ...entry, work_type_id: 'other' }]),
    record('2026-12-12', [entry, { ...entry, duration_hours: 21 }]), record('2026-12-13'),
    record('2026-12-15', []),
  ];
  const days = makePlan({ items, occupied: (date) => date === '2026-12-16' });
  assert.deepEqual(days.filter((day) => !day.issue).map((day) => day.date), ['2026-12-14']);
  assert.deepEqual(days[0].rows, [{ workTypeId: 'lessons', hours: 3.75, place: 'school' }]);
  assert.equal(days[0].total, 3.75);
  assert.match(days[1].issue, /уже есть/);
  assert.match(days[2].issue, /правки/);
  assert.match(days[3].issue, /нет работ/);
  assert.match(days[4].issue, /архив/);
  assert.match(days[5].issue, /исходную запись/);
  assert.match(days[6].issue, /не наступил/);
  assert.ok(makePlan({ items, startedOn: '2026-12-15' }).every((day) => day.issue));
});

test('повтор отменяет применение после изменения источника или появления новой записи', () => {
  const selected = [makePlan()[0]];
  assert.equal(unchangedSelection(selected, makePlan()), true);
  assert.equal(unchangedSelection(selected, makePlan({ occupied: () => true })), false);
  assert.equal(unchangedSelection(selected, makePlan({ items: [record('2026-12-07'), record('2026-12-14')] })), false);
  assert.equal(unchangedSelection(selected, makePlan({ items: [record('2026-12-07', [{ ...entry, location: 'home' }])] })), false);
});

test('восстанавливает незаполненные строки, отсеивает повреждённые данные и защищает правки других дат', () => {
  const draft = {
    base: null, revision: 2, editor: {
      dayType: 'Учебный день', dayComment: 'Правки',
      rows: [{ key: 'row', place: 'school', hourText: '', minuteText: '', comment: '' }],
    },
  };
  const key = (date) => journalKey('day', 'u', 's', 't', date);
  const saved = new Map([
    [key('2026-12-14'), JSON.stringify(draft)],
    [key('2026-12-15'), JSON.stringify({ ...draft, editor: { ...draft.editor, rows: [null] } })],
    [key('2026-12-16'), '{bad data'],
  ]);
  const warnings = new Set();
  globalThis.window = {
    addEventListener: (_, listener) => warnings.add(listener),
    removeEventListener: (_, listener) => warnings.delete(listener),
    sessionStorage: {
      getItem: (name) => saved.get(name),
      setItem: () => { throw Error('нет места'); },
      removeItem: (name) => saved.delete(name),
    },
  };
  try {
    const first = dayStore(key('2026-12-14'));
    assert.equal(first.snapshot().restored, true);
    assert.deepEqual(first.snapshot().draft, draft);
    const second = dayStore(key('2026-12-15'));
    assert.equal(second.snapshot().draft, null);
    assert.equal(dayStore(key('2026-12-16')).snapshot().draft, null);
    second.update({ draft });
    first.update({ draft: null });
    assert.equal(first.snapshot().restored, false);
    assert.equal(second.snapshot().stored, false);
    assert.deepEqual(second.snapshot().draft, draft);
    assert.equal(saved.has(key('2026-12-15')), false);
    assert.equal(warnings.size, 1);
    clearWorkloadDrafts();
    assert.equal(warnings.size, 0);
  } finally {
    delete globalThis.window;
  }
});

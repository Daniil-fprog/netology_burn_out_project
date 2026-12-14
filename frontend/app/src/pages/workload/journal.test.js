import test from 'node:test';
import assert from 'node:assert/strict';
import { displayDuration, durationError, entryData, formatTime, lessonTime, parseWorkPhrases, readDuration, recordToken, splitDuration, sumHours, sumRows } from './journal.js';
import { clearWorkloadDrafts, dayStore, journalKey, readPreferences, writePreferences } from './storage.js';
import { startDictation } from './dictation.js';
import { breakdown } from './breakdown.js';

const workTypes = [
  { id: '1', code: 'lessons', name: 'Проведение уроков', is_active: true },
  { id: '2', code: 'grading', name: 'Проверка работ', is_active: true },
  { id: '3', code: 'preparation', name: 'Подготовка к уроку', is_active: true },
  { id: '4', code: 'meetings_methodology', name: 'Совещания', is_active: false },
  { id: '5', code: 'other', name: 'Другое', is_active: true },
];

test('распределение объединяет одинаковые работы дома и в школе', () => {
  const parts = breakdown([
    { workTypeId: '1', ...splitDuration(3.75), place: 'school' },
    { workTypeId: '2', ...splitDuration(0.5), place: 'school' },
    { workTypeId: '2', ...splitDuration(0.75), place: 'home' },
  ], workTypes);
  assert.deepEqual(parts.map((p) => [p.name, p.percent, p.start, p.end]), [
    ['Проведение уроков', '75%', 0, 75],
    ['Проверка работ', '25%', 75, 100],
  ]);
  assert.notEqual(parts[0].color, parts[1].color);
  assert.deepEqual(breakdown([], workTypes), []);
});

test('цвета в диаграмме различаются даже для далёких друг от друга позиций справочника', () => {
  const types = Array.from({ length: 10 }, (_, id) => ({ id, name: String(id) }));
  const parts = breakdown([0, 9].map((workTypeId) => ({ workTypeId, ...splitDuration(1) })), types);
  assert.notEqual(parts[0].color, parts[1].color);
});

test('разбирает количество уроков и длительность одного урока', () => {
  for (const phrase of ['5 уроков по 45 минут', 'пять уроков по сорок пять минут']) {
    assert.deepEqual(parseWorkPhrases(phrase, workTypes), [{ fragment: phrase, workTypeId: '1', hours: 3.75, place: 'school' }]);
  }
});

test('подсчёт уроков сохраняет формат журнала и игнорирует пустые строки', () => {
  const row = { workTypeId: '1', comment: '', place: 'school', ...lessonTime('5', '45') };
  assert.deepEqual(entryData(row), { work_type_id: '1', comment: null, location: 'school', duration_hours: 3.75 });
  assert.equal(sumRows([row, splitDuration(1), { ...row, ...lessonTime('', '45') }]), 3.75);
  assert.equal(readDuration(lessonTime(32, 45)), 24);
  assert.equal(readDuration(lessonTime(33, 45)), null);
  assert.equal(readDuration(lessonTime('1.5', 40)), null);
  assert.equal(formatTime(-1.95), '−1 ч 57 мин');
  assert.equal(formatTime(5.25), '5 ч 15 мин');
  assert.equal(formatTime(null), '—');
});

test('для уроков без времени запрашивает длительность, понимает разговорные фразы', () => {
  const phrase = 'Провела пять уроков';
  assert.equal(parseWorkPhrases(phrase, workTypes)[0].needsLessonMinutes, true);
  assert.equal(parseWorkPhrases(phrase, workTypes, 40)[0].hours, 3.3333);
  const parsed = parseWorkPhrases('Полчаса проверяла тетради дома; час готовилась к урокам; полтора часа проверяла работы; проверка работ 2 час; проверка работ час с половиной', workTypes);
  assert.deepEqual(parsed.map((row) => row.hours), [0.5, 1, 1.5, 2, 1.5]);
  assert.equal(parsed[0].place, 'home');
  const classHour = { id: '6', code: 'class_management', name: 'Классное руководство', is_active: true };
  assert.equal(parseWorkPhrases('Классный час 45 минут', [classHour])[0].hours, 0.75);
});

test('разбирает длительность, места и несколько работ', () => {
  const parsed = parseWorkPhrases('Проверяла работы дома 30 минут; подготовка к уроку 1,5 часа\nПроверка работ 2 ч 15 мин вне школы', workTypes);
  assert.deepEqual(parsed.map(({ workTypeId, hours, place }) => [workTypeId, hours, place]), [
    ['2', 0.5, 'home'], ['3', 1.5, 'school'], ['2', 2.25, 'other'],
  ]);
});

test('показывает неизвестные и архивные работы, отсутствие длительности и превышение суток', () => {
  const parsed = parseWorkPhrases('Ремонт 2 часа; совещание 30 минут; проведение уроков; 40 уроков по 45 минут; проверка работ -2 часа', workTypes);
  assert.deepEqual(parsed.map((entry) => entry.workTypeId), Array(5).fill(undefined));
  assert.equal(parsed[0].error, 'Вид работы не распознан');
  assert.equal(parsed[1].error, 'Вид работы не распознан');
  assert.match(parsed[2].error, /длительность/);
  assert.match(parsed[3].error, /24 часов/);
  assert.match(parsed[4].error, /длительность/);
});

test('часы и минуты сохраняют точность четырёх десятичных знаков API', () => {
  assert.equal(displayDuration(1.25), '1 ч 15 мин');
  assert.equal(displayDuration(0.0167), '1 мин');
  assert.equal(displayDuration(0.0001), '0,006 мин');
  for (let decimal = 1; decimal <= 240_000; decimal += 1) {
    const hours = decimal / 10_000;
    const actual = readDuration(splitDuration(hours));
    if (actual !== hours) assert.equal(actual, hours);
  }
});

test('подсказка времени различает предел суток, неверные минуты и пустую длительность', () => {
  const time = (hourText, minuteText) => durationError({ hourText, minuteText });
  assert.equal(time('24', '00'), null);
  assert.match(time('24', '15'), /24 часов/);
  assert.match(time('25', '0'), /24 часов/);
  assert.match(time('1', '65'), /меньше 60/);
  assert.match(time('', ''), /больше нуля/);
  assert.match(time('0', 'abc'), /числами/);
  assert.match(durationError(lessonTime(33, 45)), /24 часов/);
  assert.equal(durationError(lessonTime(32, 45)), null);
});

test('проверяет валидность полей времени и складывает часы с точностью API', () => {
  assert.equal(readDuration({ hourText: '0', minuteText: '60' }), null);
  assert.equal(readDuration({ hourText: '0', minuteText: '' }), null);
  assert.equal(readDuration({ hourText: '24', minuteText: '1' }), null);
  assert.equal(readDuration({ hourText: '0', minuteText: '1' }), 0.0167);
  assert.equal(sumHours([23.9833, 0.0167]), 24);
  assert.equal(sumHours([23.9834, 0.0167]), 24.0001);
});

test('снимок записи учитывает изменения при неизменившейся сумме и игнорирует порядок строк', () => {
  const a = { id: 'a', work_type_id: '1', duration_hours: 1, location: 'home', comment: null };
  const b = { id: 'b', work_type_id: '2', duration_hours: 2, location: 'school', comment: null };
  const record = (entries) => ({ day_type: 'Учебный день', actual: { id: 'x', status: 'draft', comment: null, entries } });
  assert.equal(recordToken(record([a, b])), recordToken(record([b, a])));
  assert.notEqual(recordToken(record([a, b])), recordToken(record([{ ...a, location: 'school' }, b])));
});

test('черновики и предпочтения изолированы по контексту и используют разный срок хранения', () => {
  const local = new Map();
  const session = new Map();
  const storage = (map) => ({ getItem: (key) => map.get(key), setItem: (key, value) => map.set(key, value), removeItem: (key) => map.delete(key) });
  globalThis.window = { localStorage: storage(local), sessionStorage: storage(session) };
  try {
    const date = '2026-12-13';
    const key = journalKey('day', 'u1', 's1', 't1', date);
    const store = dayStore(key);
    const draft = { editor: { dayComment: 'Новые правки' }, revision: 1 };
    store.update({ draft });
    store.update({ saving: 'draft' });
    assert.deepEqual(dayStore(key).snapshot().draft, draft);
    assert.deepEqual(JSON.parse(session.get(key)), draft);
    assert.equal(local.has(key), false);
    for (const other of [['u2', 's1', 't1', date], ['u1', 's2', 't1', date], ['u1', 's1', 't2', date], ['u1', 's1', 't1', '2026-12-12']]) {
      assert.equal(dayStore(journalKey('day', ...other)).snapshot().draft, null);
    }
    const prefsKey = journalKey('preferences', 'u1', 's1');
    const preferences = { favorites: ['1'], recent: [], templates: [] };
    assert.equal(writePreferences(prefsKey, preferences), true);
    assert.deepEqual(JSON.parse(local.get(prefsKey)), preferences);
    assert.deepEqual(readPreferences(journalKey('preferences', 'u2', 's1')).favorites, []);
    store.update({ draft: null, saving: null });
    assert.equal(session.has(key), false);
  } finally {
    delete globalThis.window;
  }
});

test('диктовка сообщает о недоступном микрофоне и игнорирует результат после отмены', () => {
  let engine;
  class Recognition {
    constructor() { engine = this; }
    start() { this.started = true; }
    abort() { this.aborted = true; }
  }
  const events = [];
  const callbacks = {
    onText: (value) => events.push(value), onError: (value) => events.push(value), onEnd: () => events.push('end'),
  };
  startDictation(Recognition, callbacks);
  assert.equal(engine.started, true);
  assert.equal(engine.lang, 'ru-RU');
  engine.onerror({ error: 'audio-capture' });
  engine.onend();
  const stop = startDictation(Recognition, callbacks);
  engine.onresult({ results: [[{ transcript: ' пять уроков ' }]] });
  stop();
  assert.equal(engine.aborted, true);
  engine.onresult({ results: [[{ transcript: 'запоздалый результат' }]] });
  engine.onend();
  assert.deepEqual(events, ['audio-capture', 'пять уроков']);
});

test('выход удаляет черновики разных аккаунтов и блокирует запись запоздалых ответов', () => {
  const firstKey = journalKey('day', 'account-a', 'school', 'teacher-a', '2026-12-13');
  const secondKey = journalKey('day', 'account-b', 'school', 'teacher-b', '2026-12-13');
  const session = new Map([[secondKey, '{}'], ['other-module', '{}']]);
  globalThis.window = { sessionStorage: {
    get length() { return session.size; },
    key: (index) => [...session.keys()][index],
    getItem: (key) => session.get(key),
    setItem: (key, value) => session.set(key, value),
    removeItem: (key) => session.delete(key),
  } };
  try {
    const store = dayStore(firstKey);
    store.update({ draft: { revision: 1 } });
    clearWorkloadDrafts();
    store.update({ draft: { revision: 2 } });
    assert.deepEqual([...session.keys()], ['other-module']);
    assert.equal(store.snapshot().draft, null);
    assert.equal(dayStore(firstKey).snapshot().draft, null);
  } finally {
    delete globalThis.window;
  }
});

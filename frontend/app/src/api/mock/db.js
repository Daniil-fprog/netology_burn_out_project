// Демо-данные заглушки в формате таблиц MVP 1
import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import catalog from './surveys.json';

dayjs.extend(isoWeek);

export const TODAY = dayjs().format('YYYY-MM-DD');
const STAMP = '2026-09-01T09:00:00Z';

// Пароль у всех демо-пользователей: demo
export const users = [
  { id: 1, name: 'Белова Ирина В.', login: 'teacher' },
  { id: 2, name: 'Кузнецов Андрей М.', login: 'director' },
  { id: 3, name: 'Лебедева Наталья О.', login: 'head' },
  { id: 4, name: 'Морозов Виктор Е.', login: 'group_head' },
  { id: 5, name: 'Даниил', login: 'admin' },
  { id: 6, name: 'Новиков Пётр', login: 'newbie' },
].map((u) => ({ ...u, phone: null, is_active: true, created_at: STAMP, updated_at: STAMP }));

export const roles = { 1: ['teacher'], 2: ['director'], 3: ['head'], 4: ['group_head'], 5: ['system_admin'], 6: [] };
export const access = { 1: ['S1'], 2: ['S1'], 3: ['S1', 'S2'], 4: ['S1', 'S2'], 5: [], 6: [] };

export const schools = [
  { id: 'S1', name: 'Школа № 101', external_code: 'school-101', created_at: STAMP, updated_at: STAMP },
  { id: 'S2', name: 'Гимназия № 9', external_code: 'gym-9', created_at: STAMP, updated_at: STAMP },
];

const wt = (id, code, name, category_group, complexity_weight, requires_comment = false) => ({
  id, code, name, category_group, complexity_weight: complexity_weight.toFixed(4), requires_comment,
  is_active: true, description: null, archived_at: null, created_at: STAMP, updated_at: STAMP,
});
export const workTypes = [
  wt('WT1', 'lessons', 'Проведение уроков', 'teaching', 0.1),
  wt('WT2', 'substitutions', 'Замены', 'teaching', 0.1),
  wt('WT3', 'preparation', 'Подготовка к уроку', 'teaching_support', 0.15),
  wt('WT4', 'grading', 'Проверка работ', 'teaching_support', 0.1),
  wt('WT5', 'documentation', 'Документация', 'administrative', 0.1),
  wt('WT6', 'parent_communication', 'Работа с родителями', 'communication', 0.1),
  wt('WT7', 'class_management', 'Классное руководство', 'student_support', 0.1),
  wt('WT8', 'meetings_methodology', 'Совещания и методработа', 'professional_development', 0.1),
  wt('WT9', 'other', 'Другое', 'other', 0.05, true),
];
const WT = Object.fromEntries(workTypes.map((w) => [w.code, w]));

const teacherSeed = [
  ['T1', 'S1', 'Белова Ирина В.', 'Русский язык', 1, 1.5],
  ['T2', 'S1', 'Гусев Алексей П.', 'Физика', null, 0.8],
  ['T3', 'S1', 'Морозова Елена С.', 'Начальные классы', null, 1.2],
  ['T4', 'S1', 'Тарасов Дмитрий М.', 'История', null, 1.0],
  ['T5', 'S1', 'Абрамова Ольга Н.', 'Математика', null, 1.1],
  ['T6', 'S2', 'Жукова Светлана Р.', 'Математика', null, 1.1],
  ['T7', 'S2', 'Зайцев Павел И.', 'Информатика', null, 0.7],
];
export const teachers = teacherSeed.map(([id, school_id, full_name, subject, user_id, load]) => ({
  id, school_id, user_id, external_id: `t-${id.slice(1).padStart(3, '0')}`, full_name, subject, is_active: true,
  created_at: dayjs(TODAY).subtract(8, 'week').format('YYYY-MM-DDT09:00:00[Z]'), _load: load,
}));

export const surveys = catalog.surveys.map((s) => ({ ...s, status: 'published', is_current: true }));

function mulberry32(seed) {
  return function rand() {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261202);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const q = (x) => Math.round(x * 2) / 2;
const clamp = (v) => Math.max(1, Math.min(5, Math.round(v)));

let seq = 1;
export const nextId = (p) => `${p}-${seq++}`;

export function period(cadence, date) {
  const d = dayjs(date);
  if (cadence === 'daily') return [date, date];
  if (cadence === 'weekly') return [d.startOf('isoWeek').format('YYYY-MM-DD'), d.endOf('isoWeek').format('YYYY-MM-DD')];
  return [d.startOf('month').format('YYYY-MM-DD'), d.endOf('month').format('YYYY-MM-DD')];
}

export const dailyLogs = [];
export const responses = [];

const COMMENTS = [
  'Три контрольных подряд, проверяла до ночи. Устала, но коллега подменила на дежурстве.',
  'Обычный день, всё успела.',
  'Две замены и совещание после уроков, к вечеру сил не осталось.',
  'Спокойно, дети работали хорошо.',
  'Много бумажной работы, отчёт в последний момент.',
];

function nlp(text) {
  const neg = /устал|сил не|ночи|последний момент/i.test(text);
  const pos = /хорошо|спокойно|успела/i.test(text);
  const score = neg ? 22 + Math.round(rand() * 15) : pos ? 70 + Math.round(rand() * 20) : 45 + Math.round(rand() * 10);
  const label = score < 35 ? 'negative' : score > 65 ? 'positive' : 'neutral';
  const confidence = score < 35 ? Math.round(((35 - score) / 35) * 50 + 50) : score > 65 ? Math.round(((score - 65) / 35) * 50 + 50) : Math.round((Math.abs(score - 50) / 15) * 50);
  return { sentiment_label: label, sentiment_score: score, model_confidence: confidence };
}

export function analysesFor(response, codes) {
  return codes.map((code) => ({
    id: nextId('A'), answer_id: `${response.id}-${code}`, question_code: code, status: 'completed',
    model_name: 'tfidf-logreg', model_version: '1.0', schema_version: '1',
    result: nlp(response.answers[code]), error_code: null, analyzed_at: response.updated_at,
  }));
}

function makeResponse(t, survey, date, status, answers) {
  const [ps, pe] = period(survey.cadence, date);
  const at = `${date}T10:${String(10 + Math.floor(rand() * 40)).padStart(2, '0')}:00Z`;
  const r = {
    id: nextId('R'), school_id: t.school_id, teacher_id: t.id, survey_code: survey.code, survey_version: survey.version,
    cadence: survey.cadence, assessment_date: date, period_start: ps, period_end: pe, comment_reference_date: date,
    status, source: 'web_form', consent_given: true, consented_at: at, approved_at: status === 'approved' ? at : null,
    lock_version: 1, created_at: at, updated_at: at, answers,
  };
  const texts = survey.questions.filter((x) => x.type === 'long_text' && answers[x.id]).map((x) => x.id);
  r.text_analyses = analysesFor(r, texts);
  return r;
}

function scaleAnswers(survey, base) {
  const a = {};
  for (const x of survey.questions) {
    if (x.type === 'integer_scale') a[x.id] = clamp(base + (rand() - 0.5) * 1.6);
    else if (x.type === 'single_choice') a[x.id] = pick(x.options).value;
    else if (x.required || rand() > 0.5) a[x.id] = pick(COMMENTS);
  }
  return a;
}

const START = dayjs(TODAY).subtract(6, 'week').startOf('isoWeek');
const [daily, weekly, monthly] = surveys;

for (const t of teachers) {
  for (let d = START; d.isBefore(dayjs(TODAY).add(1, 'day'), 'day'); d = d.add(1, 'day')) {
    const date = d.format('YYYY-MM-DD');
    const weekend = d.isoWeekday() > 5;
    const isToday = date === TODAY;
    if (!isToday && rand() < (weekend ? 0.55 : 0.12)) continue;
    const entries = [];
    const add = (code, h, location = 'school', comment = null) => {
      if (h > 0) entries.push({ id: nextId('E'), work_type_id: WT[code].id, duration_hours: q(h), location, comment });
    };
    if (!weekend) {
      add('lessons', 3.5 + rand() * 2.5);
      if (rand() < 0.25) add('substitutions', 0.75 + rand() * 1.5, 'school', pick(['7 «Б»', '5 «А», литература', null]));
      add('preparation', (0.5 + rand() * 1.5) * t._load, rand() < 0.6 ? 'home' : 'school');
      add('grading', (0.5 + rand() * 2) * t._load, rand() < 0.7 ? 'home' : 'school');
      if (rand() < 0.4) add('documentation', 0.5 + rand());
      if (rand() < 0.3) add('parent_communication', 0.5 + rand() * 0.5, rand() < 0.5 ? 'home' : 'school');
      if (rand() < 0.2) add('meetings_methodology', 1 + rand());
    } else {
      add('grading', 1 + rand() * 2.5 * t._load, 'home');
      if (rand() < 0.4) add('preparation', 1 + rand() * 1.5, 'home');
    }
    const status = isToday ? 'draft' : rand() < 0.9 ? 'completed' : 'draft';
    const stamp = `${date}T12:00:00Z`;
    dailyLogs.push({
      id: nextId('L'), teacher_id: t.id, work_date: date, day_type: weekend ? 'Выходной' : 'Учебный день', status,
      comment: rand() < 0.15 ? pick(['Совещание затянулось.', 'Открытый урок.', null]) : null,
      completed_at: status === 'completed' ? stamp : null, completed_by: status === 'completed' ? t.user_id : null,
      entries, created_at: stamp, updated_at: stamp,
    });

    if (isToday || weekend || rand() < 0.2) continue;
    const total = entries.reduce((s, e) => s + e.duration_hours, 0);
    responses.push(makeResponse(t, daily, date, 'approved', scaleAnswers(daily, 1.5 + total / 3.2)));
  }
  for (let w = START; w.isBefore(dayjs(TODAY).startOf('isoWeek')); w = w.add(1, 'week')) {
    if (rand() < 0.2) continue;
    responses.push(makeResponse(t, weekly, w.add(4, 'day').format('YYYY-MM-DD'), 'approved', scaleAnswers(weekly, 2.5 + rand())));
  }
  const lastMonth = dayjs(TODAY).subtract(1, 'month').endOf('month');
  responses.push(makeResponse(t, monthly, lastMonth.format('YYYY-MM-DD'), 'approved', scaleAnswers(monthly, 3)));
}

// у демо-учителя сегодня черновик ежедневной анкеты
{
  const t = teachers[0];
  const r = makeResponse(t, daily, TODAY, 'draft', scaleAnswers(daily, 4));
  r.text_analyses = r.text_analyses.map((a) => ({ ...a, status: 'pending', result: null, analyzed_at: null }));
  responses.push(r);
  responses.find((x) => x.teacher_id === 'T4' && x.status === 'approved').status = 'deactivated';
}

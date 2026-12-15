// Заглушка backend MVP 1: те же адреса /api/v1, права и формат ответов
import dayjs from 'dayjs';
import { ApiError } from '../errors';
import * as db from './db';

const MANAGER_ROLES = ['director', 'head', 'group_head', 'system_admin'];
const DIRECTORY_ROLES = ['director', 'head', 'group_head', 'teacher'];
const FACT_ROLES = ['teacher', 'head', 'group_head'];
const SURVEY_ROLES = FACT_ROLES;
const LOCATIONS = ['school', 'home', 'other'];
const DAY_TYPES = ['Учебный день', 'Выходной', 'Каникулы', 'Отпуск', 'Больничный', 'Другое'];
const clone = (x) => structuredClone(x);
const now = () => new Date().toISOString();
const latency = () => new Promise((r) => setTimeout(r, 120 + Math.random() * 220));

function page(items, query) {
  const pageNo = Math.max(1, Number(query.page ?? 1));
  const size = Math.max(1, Number(query.page_size ?? 50));
  const start = (pageNo - 1) * size;
  return { page: pageNo, page_size: size, total: items.length, items: items.slice(start, start + size) };
}

function currentUser(token) {
  const id = Number(String(token ?? '').replace('mock-token-', ''));
  const user = db.users.find((u) => u.id === id);
  if (!user) throw new ApiError(401, 'Не авторизован');
  return user;
}

const rolesOf = (user) => db.roles[user.id] ?? [];
const isAdmin = (user) => rolesOf(user).includes('system_admin');
const hasAny = (user, list) => rolesOf(user).some((r) => list.includes(r));

function requireAdmin(user) {
  if (!isAdmin(user)) throw new ApiError(403, 'Недостаточно прав');
}

function requireSchool(user, schoolId, roles) {
  if (isAdmin(user)) {
    if (!db.schools.some((s) => s.id === schoolId)) throw new ApiError(404, 'Школа не найдена');
    return;
  }
  if (!(db.access[user.id] ?? []).includes(schoolId)) throw new ApiError(403, 'Нет доступа к этой школе');
  if (roles && !hasAny(user, roles)) throw new ApiError(403, 'Недостаточно прав');
}

const findOwnTeacher = (user, schoolId) => db.teachers.find((t) => t.user_id === user.id && t.school_id === schoolId) ?? null;

function requireOwnTeacher(user, schoolId) {
  if (!hasAny(user, ['teacher', 'system_admin'])) throw new ApiError(403, 'Действие доступно только преподавателю');
  const t = findOwnTeacher(user, schoolId);
  if (!t) throw new ApiError(403, 'Учётная запись не связана с педагогом');
  if (!t.is_active) throw new ApiError(403, 'Профиль преподавателя деактивирован');
  return t;
}

function teacherIdFilter(user, schoolId) {
  if (hasAny(user, MANAGER_ROLES)) return null;
  if (!hasAny(user, ['teacher'])) return null;
  const t = findOwnTeacher(user, schoolId);
  if (!t) throw new ApiError(403, 'Учётная запись не связана с педагогом');
  return t.id;
}

function requireTeacherAccess(user, schoolId, teacherId) {
  if (hasAny(user, MANAGER_ROLES)) return;
  const t = findOwnTeacher(user, schoolId);
  if (!hasAny(user, ['teacher']) || !t || t.id !== teacherId) throw new ApiError(404, 'Педагог не найден');
}

function teacherInSchool(schoolId, teacherId) {
  const t = db.teachers.find((x) => x.id === teacherId && x.school_id === schoolId);
  if (!t) throw new ApiError(404, 'Педагог не найден');
  return t;
}

const teacherOut = (t) => ({
  started_on: t.started_on ?? t.created_at.slice(0, 10), ended_on: t.ended_on ?? null, restore_on: t.restore_on ?? null,
  id: t.id, user_id: t.user_id, external_id: t.external_id, full_name: t.full_name, subject: t.subject, is_active: t.is_active,
});
const wtById = (id) => db.workTypes.find((w) => w.id === id);

function dailyDict(teacher, log, comments = true) {
  const total = log.entries.reduce((s, e) => s + e.duration_hours, 0);
  const byLoc = (loc) => log.entries.filter((e) => e.location === loc).reduce((s, e) => s + e.duration_hours, 0);
  const byCode = {};
  for (const w of db.workTypes) byCode[`actual_${w.code}_hours`] = 0;
  for (const e of log.entries) {
    const code = wtById(e.work_type_id)?.code;
    if (`actual_${code}_hours` in byCode) byCode[`actual_${code}_hours`] += e.duration_hours;
  }
  const home = byLoc('home');
  const row = {
    teacher_id: teacher.id,
    external_teacher_id: teacher.external_id,
    work_date: log.work_date,
    day_type: log.day_type,
    actual: {
      id: log.id,
      version: log.updated_at,
      status: log.status,
      total_hours: total,
      total_complete: log.status === 'completed',
      entries: log.entries.map((e) => ({ ...e })),
      ...byCode,
      at_school_hours: byLoc('school'),
      at_home_hours: home,
      comment: log.comment,
    },
    metrics: {
      at_home_share: total ? home / total : null,
      week_start: dayjs(log.work_date).startOf('isoWeek').format('YYYY-MM-DD'),
    },
  };
  if (!comments) {
    delete row.actual.comment;
    for (const e of row.actual.entries) delete e.comment;
  }
  return row;
}

function validateEntries(entries, status, dayType, replacing = true) {
  if (status === 'completed' && dayType === 'Учебный день' && !entries.length) {
    throw new ApiError(422, 'Добавьте хотя бы одну работу или поменяйте вид дня');
  }
  for (const e of entries) {
    if (!(e.duration_hours > 0)) throw new ApiError(422, 'Длительность работы должна быть больше нуля');
    if (e.duration_hours > 24) throw new ApiError(422, 'Одна работа не может быть дольше 24 часов');
    if (!LOCATIONS.includes(e.location)) throw new ApiError(422, 'Неизвестное место работы');
  }
  if (entries.reduce((s, e) => s + e.duration_hours, 0) > 24) throw new ApiError(422, 'Сумма работ за день не может быть больше 24 часов');
  for (const e of entries) {
    const w = wtById(e.work_type_id);
    if (!w || (replacing && !w.is_active)) throw new ApiError(422, 'Неизвестный или архивный тип работы');
    if (w.requires_comment && !e.comment?.trim()) throw new ApiError(422, 'Добавьте обязательный комментарий к работе');
  }
}

const toEntries = (entries, userId) => entries.map((e) => ({
  id: db.nextId('E'), work_type_id: e.work_type_id, duration_hours: Number(e.duration_hours), location: e.location,
  comment: e.comment ?? null, created_by: userId, updated_by: userId,
}));

const surveyByCode = (code, version) => {
  const s = db.surveys.find((x) => x.code === code && (!version || x.version === version));
  if (!s) throw new ApiError(404, 'Опрос не найден');
  return s;
};
const definition = (s) => {
  const { status, is_current: _, ...rest } = s;
  return clone(rest);
};

function expectedSurveys(from, to, teacher) {
  const periods = [...(teacher.previous_periods ?? []), {
    start: teacher.started_on ?? teacher.created_at.slice(0, 10), end: teacher.ended_on ?? to.format('YYYY-MM-DD'),
  }];
  let days = 0;
  let weekly = 0;
  let monthly = 0;
  const today = surveyDay();
  if (to.isAfter(today, 'day')) to = today;
  for (let d = from; !d.isAfter(to, 'day'); d = d.add(1, 'day')) {
    const date = d.format('YYYY-MM-DD');
    if (!periods.some((p) => p.start <= date && date <= p.end)) continue;
    if (d.isoWeekday() <= 5) days += 1;
    if (surveyOpen('weekly', d)) weekly += 1;
    if (surveyOpen('monthly', d)) monthly += 1;
  }
  return { daily: days, weekly, monthly };
}

function responseDict(r, includeComments) {
  const survey = surveyByCode(r.survey_code, r.survey_version);
  const textCodes = new Set(survey.questions.filter((x) => x.type === 'long_text').map((x) => x.id));
  const answers = Object.fromEntries(Object.entries(r.answers).filter(([k]) => includeComments || !textCodes.has(k)));
  const { answers: _, text_analyses: ta, ...rest } = r;
  if (r.consent_revoked_at) return clone({ ...rest, answers: {}, text_analyses: [] });
  return clone({ ...rest, answers, text_analyses: includeComments ? ta.filter((a) => !a.stale) : [] });
}

function validateAnswers(survey, answers) {
  const byId = Object.fromEntries(survey.questions.map((x) => [x.id, x]));
  const unknown = Object.keys(answers).filter((k) => !byId[k]);
  if (unknown.length) throw new ApiError(422, `Неизвестные вопросы: ${unknown.join(', ')}`);
  const missing = survey.questions.filter((x) => x.required && (answers[x.id] === undefined || answers[x.id] === '' || answers[x.id] === null));
  if (missing.length) throw new ApiError(422, `Нет обязательных ответов: ${missing.map((x) => x.title).join('; ')}`);
  for (const [k, v] of Object.entries(answers)) {
    const x = byId[k];
    if (x.type === 'integer_scale' && (!Number.isInteger(v) || v < x.min || v > x.max)) throw new ApiError(422, `${x.title}: значение вне шкалы`);
    if (x.type === 'single_choice' && !x.options.some((o) => o.value === v)) throw new ApiError(422, `${x.title}: недопустимый вариант`);
    if (x.type === 'long_text' && (typeof v !== 'string' || v.trim().length < (x.min_length ?? 1) || v.length > (x.max_length ?? 3000))) throw new ApiError(422, `${x.title}: неверная длина текста`);
  }
}

// имитация NLP worker: анализ появляется через несколько секунд
function queueNlp(r, codes) {
  for (const a of r.text_analyses) if (codes.includes(a.question_code)) a.stale = true;
  const fresh = db.analysesFor(r, codes).map((a) => ({ ...a, status: 'pending', result: null, analyzed_at: null, _result: a.result }));
  r.text_analyses.push(...fresh);
  setTimeout(() => { for (const a of fresh) if (!a.stale) a.status = 'processing'; }, 1500);
  setTimeout(() => {
    for (const a of fresh) {
      if (a.stale) continue;
      a.status = 'completed';
      a.result = a._result;
      a.analyzed_at = now();
      delete a._result;
    }
  }, 5000);
}

function surveyDay() {
  const local = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(new Date());
  return dayjs(local);
}

function surveyOpen(cadence, day) {
  return cadence === 'daily' || (day.day() === 5 && (cadence === 'weekly'
    || (cadence === 'monthly' && day.add(7, 'day').month() !== day.month())));
}

function ownResponse(user, schoolId, id) {
  requireSchool(user, schoolId, ['teacher']);
  const own = requireOwnTeacher(user, schoolId);
  const r = db.responses.find((x) => x.id === id && x.school_id === schoolId);
  if (!r || r.teacher_id !== own.id) throw new ApiError(404, 'Ответ не найден');
  const today = surveyDay();
  if (!surveyOpen(r.cadence, today)) throw new ApiError(403, 'Сегодня эта анкета недоступна');
  if (r.cadence !== 'daily' && db.period(r.cadence, today.format('YYYY-MM-DD'))[0] !== r.period_start) {
    throw new ApiError(409, 'Период этого черновика уже закончился');
  }
  if (r.assessment_date < own.started_on) throw new ApiError(403, 'Архивная анкета доступна только для чтения');
  return r;
}

function checkRange(query) {
  if (query.date_from && query.date_to && query.date_from > query.date_to) throw new ApiError(422, 'date_from позже date_to');
}

const referenceSettings = {
  hours_per_day: 36 / 5,
  excluded_day_types: ['Выходной', 'Отпуск', 'Больничный'],
};

function compareTime(hours, reference) {
  const delta = Number((hours - reference).toFixed(4));
  const label = delta > 0 ? 'Выше ориентира' : delta < 0 ? 'Ниже ориентира'
    : reference ? 'На уровне ориентира' : 'Нет рабочих дней';
  return { hours, reference, delta, ratio: reference ? delta / reference : null, label };
}

function answerTable(responses) {
  const first = ['Время отправки', 'Код педагога', 'Дата анкеты', 'Тип анкеты', 'Версия', 'Согласие дано'];
  const last = ['Время согласия', 'Статус'];
  const types = { daily: 'Ежедневная', weekly: 'Еженедельная', monthly: 'Ежемесячная' };
  const statuses = { approved: 'Отправлена', draft: 'Черновик', deactivated: 'Деактивирована', withdrawn: 'Отозвана' };
  const questions = { daily: [], weekly: [], monthly: [] };
  const time = (v) => v ? dayjs(v).format('DD.MM.YYYY HH:mm:ss') : null;
  const records = responses.map((r) => {
    const row = {
      'Время отправки': time(r.approved_at), 'Код педагога': 'key-' + r.teacher_id.toLowerCase(),
      'Дата анкеты': dayjs(r.assessment_date).format('DD.MM.YYYY'), 'Тип анкеты': types[r.cadence],
      'Версия': r.survey_version, 'Согласие дано': r.consent_given ? 'Да' : 'Нет',
      'Время согласия': time(r.consented_at), 'Статус': statuses[r.status],
    };
    for (const q of surveyByCode(r.survey_code, r.survey_version).questions) {
      if (q.type === 'long_text') continue;
      const title = q.title.trim();
      const name = first.includes(title) || last.includes(title) ? 'Вопрос · ' + title : title;
      questions[r.cadence].push(name);
      const v = r.answers[q.id];
      row[name] = q.options?.find((o) => o.value === v)?.label ?? v;
    }
    return row;
  });
  const columns = [...first, ...new Set(Object.values(questions).flat()), ...last];
  const rows = records.map((r) => Object.fromEntries(columns.map((c) => [c, r[c] ?? null])));
  return { columns, rows };
}

function exportBlob(rows, format, columns) {
  if (format === 'json') return new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' });
  const esc = (v) => {
    if (v == null) return '';
    const prefix = /^\s*[=+@-]/.test(String(v)) ? "'" : '';
    return '"' + prefix + String(v).replace(/"/g, '""') + '"';
  };
  const csv = [columns, ...rows.map((r) => columns.map((c) => r[c]))]
    .map((line) => line.map(esc).join(';')).join('\r\n');
  return new Blob(['\uFEFF', csv], { type: 'text/csv' });
}

function rememberPeriod(t) {
  t.previous_periods = [...(t.previous_periods ?? []), { start: t.started_on, end: t.ended_on, archive_reason: t.archive_reason }];
  t.archive_reason = null;
}

function activateTeacher(t, day) {
  rememberPeriod(t);
  Object.assign(t, { is_active: true, started_on: day, ended_on: null, restore_on: null });
}

const routes = [
  ...['archive', 'restore', 'cancel-restore'].map((action) => ({
    method: 'POST', path: `/api/v1/schools/:schoolId/teachers/:teacherId/${action}`,
    handle: ({ user, params, body }) => {
      requireAdmin(user);
      const t = teacherInSchool(params.schoolId, params.teacherId);
      if (action === 'cancel-restore') {
        if (!t.restore_on) throw new ApiError(409, 'Восстановление не запланировано');
        t.restore_on = null;
      } else if (action === 'archive') {
        const dates = [
          ...db.dailyLogs.filter((l) => l.teacher_id === t.id).map((l) => l.work_date),
          ...db.responses.filter((x) => x.teacher_id === t.id).map((x) => x.assessment_date),
        ];
        const start = t.started_on ?? [t.created_at.slice(0, 10), ...dates].sort()[0];
        if (!t.is_active || !body.archive_reason || !body.ended_on || body.ended_on > db.TODAY || body.ended_on < start
          || dates.some((d) => d > body.ended_on)) throw new ApiError(409, 'Проверьте дату и причину архивации');
        Object.assign(t, { is_active: false, started_on: start, ended_on: body.ended_on, archive_reason: body.archive_reason });
        if (body.revoke_access && t.user_id) db.access[t.user_id] = (db.access[t.user_id] ?? []).filter((id) => id !== t.school_id);
      } else {
        const day = body.started_on;
        if (!day || !t.ended_on || day <= t.ended_on || (t.user_id && db.teachers.some((x) =>
          x.user_id === t.user_id && (x.is_active || x.restore_on || x.ended_on >= day)))) throw new ApiError(409, 'Проверьте периоды работы педагога');
        if (day > dayjs().format('YYYY-MM-DD')) t.restore_on = day;
        else activateTeacher(t, day);
      }
      return teacherOut(t);
    },
  })),
  ...['withdraw', 'revoke-consent'].map((action) => ({
    method: 'POST', path: `/api/v1/schools/:schoolId/survey-responses/:id/${action}`,
    handle: ({ user, params }) => {
      requireSchool(user, params.schoolId, ['teacher']);
      const r = db.responses.find((x) => x.id === params.id && x.school_id === params.schoolId);
      if (!r || r.teacher_id !== findOwnTeacher(user, params.schoolId)?.id) throw new ApiError(404, 'Ответ не найден');
      if (action === 'revoke-consent') {
        if (!r.consent_given && !r.consent_revoked_at) throw new ApiError(409, 'Согласие не предоставлено');
        r.consent_given = false;
        r.consent_revoked_at ??= now();
      } else if (!['approved', 'withdrawn'].includes(r.status)) throw new ApiError(409, 'Анкета не отправлена');
      r.status = 'withdrawn';
      r.withdrawn_at ??= now();
      for (const a of r.text_analyses) a.stale = true;
      return responseDict(r, true);
    },
  })),
  {
    method: 'POST', path: '/api/v1/users/login', auth: false,
    handle: ({ body }) => {
      const user = db.users.find((u) => u.login === body?.login);
      if (!user || body?.password !== (user._password ?? 'demo')) throw new ApiError(401, 'Неверный логин или пароль');
      return { access_token: `mock-token-${user.id}`, token_type: 'bearer' };
    },
  },
  {
    method: 'POST', path: '/api/v1/users/register', auth: false,
    handle: ({ body }) => {
      if (db.users.some((u) => u.login === body.login)) throw new ApiError(400, 'Пользователь с таким логином уже существует');
      const user = {
        id: Math.max(...db.users.map((u) => u.id)) + 1, name: body.name, login: body.login, phone: body.phone ?? null,
        is_active: true, created_at: now(), updated_at: now(), _password: body.password,
      };
      db.users.push(user);
      db.roles[user.id] = [];
      db.access[user.id] = [];
      const { _password, ...out } = user;
      return out;
    },
  },
  {
    method: 'GET', path: '/api/v1/users/me',
    handle: ({ user }) => {
      const { _password, ...out } = user;
      const schools = db.schools
        .filter((s) => isAdmin(user) || (db.access[user.id] ?? []).includes(s.id))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(({ id, name, external_code }) => {
          const teacher = findOwnTeacher(user, id);
          return { id, name, external_code, teacher_id: teacher?.is_active || teacher?.ended_on ? teacher.id : null,
            archived: Boolean(teacher?.ended_on), restore_on: teacher?.restore_on ?? null, started_on: teacher?.started_on ?? null };
        });
      return clone({ ...out, schools, time_zone: 'Europe/Moscow', roles: rolesOf(user) });
    },
  },
  {
    method: 'GET', path: '/api/v1/users',
    handle: ({ user }) => { requireAdmin(user); return clone(db.users.map(({ _password, ...u }) => u)); },
  },
  {
    method: 'GET', path: '/api/v1/users/:id/roles',
    handle: ({ user, params }) => {
      requireAdmin(user);
      const target = db.users.find((u) => u.id === Number(params.id));
      if (!target) throw new ApiError(404, 'Пользователь не найден');
      return clone(rolesOf(target)).sort();
    },
  },
  {
    method: 'POST', path: '/api/v1/users/:id/roles',
    handle: ({ user, params, body }) => {
      requireAdmin(user);
      const id = Number(params.id);
      if (!db.users.some((u) => u.id === id)) throw new ApiError(404, 'Пользователь не найден');
      if (Object.keys(body).length !== 1 || !['teacher', 'director', 'head', 'group_head', 'system_admin'].includes(body.role)) {
        throw new ApiError(422, 'Укажите роль');
      }
      const roles = db.roles[id] ?? (db.roles[id] = []);
      if (roles.includes(body.role)) throw new ApiError(409, 'Роль уже назначена');
      roles.push(body.role);
      return clone(roles).sort();
    },
  },
  {
    method: 'GET', path: '/api/v1/users/:id/schools',
    handle: ({ user, params }) => {
      requireAdmin(user);
      const id = Number(params.id);
      if (!db.users.some((u) => u.id === id)) throw new ApiError(404, 'Пользователь не найден');
      return clone(db.access[id] ?? []).sort();
    },
  },
  {
    method: 'DELETE', path: '/api/v1/users/:id/roles/:role',
    handle: ({ user, params }) => {
      requireAdmin(user);
      const id = Number(params.id);
      if (id === user.id && params.role === 'system_admin') throw new ApiError(409, 'Нельзя снять с себя роль системного администратора');
      if (!db.roles[id]?.includes(params.role)) throw new ApiError(404, 'Назначение роли не найдено');
      db.roles[id] = db.roles[id].filter((r) => r !== params.role);
      return clone(db.roles[id]).sort();
    },
  },
  {
    method: 'GET', path: '/api/v1/users/:id',
    handle: ({ user, params }) => {
      requireAdmin(user);
      const u = db.users.find((x) => x.id === Number(params.id));
      if (!u) throw new ApiError(404, 'Пользователь не найден');
      const { _password, ...out } = u;
      return clone(out);
    },
  },
  {
    method: 'GET', path: '/api/v1/schools',
    handle: ({ user }) => db.schools
      .filter((s) => isAdmin(user) || (db.access[user.id] ?? []).includes(s.id))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((s) => ({ id: s.id, name: s.name, external_code: s.external_code })),
  },
  {
    method: 'POST', path: '/api/v1/schools',
    handle: ({ user, body }) => {
      requireAdmin(user);
      if (!body?.name?.trim()) throw new ApiError(422, 'Укажите название школы');
      const code = body.external_code?.trim() ?? null;
      if (code === '') throw new ApiError(422, 'Код школы не может быть пустым');
      if (code && db.schools.some((school) => school.external_code === code)) {
        throw new ApiError(409, 'Школа с таким кодом уже существует');
      }
      const s = { id: db.nextId('S'), name: body.name.trim(), external_code: code, created_at: now(), updated_at: now() };
      db.schools.push(s);
      return clone(s);
    },
  },
  {
    method: 'GET', path: '/api/v1/schools/:schoolId/colleagues',
    handle: ({ user, params, query }) => {
      requireSchool(user, params.schoolId, ['teacher']);
      const own = requireOwnTeacher(user, params.schoolId);
      const items = db.teachers
        .filter((t) => t.school_id === params.schoolId && t.is_active && t.id !== own.id)
        .map(({ full_name, subject }) => ({ full_name, subject }))
        .sort((a, b) => (a.full_name ?? '').localeCompare(b.full_name ?? '', 'ru'));
      return page(items, query);
    },
  },
  {
    method: 'GET', path: '/api/v1/schools/:schoolId/teachers',
    handle: ({ user, params, query }) => {
      requireSchool(user, params.schoolId, DIRECTORY_ROLES);
      const own = teacherIdFilter(user, params.schoolId);
      const items = db.teachers
        .filter((t) => t.school_id === params.schoolId && (!own || t.id === own))
        .filter((t) => !query.subject || t.subject === query.subject)
        .sort((a, b) => a.external_id.localeCompare(b.external_id))
        .map((t) => hasAny(user, ['system_admin'])
          ? { ...teacherOut(t), archive_reason: t.archive_reason, previous_periods: t.previous_periods }
          : teacherOut(t));
      return page(items, query);
    },
  },
  {
    method: 'POST', path: '/api/v1/schools/:schoolId/teachers/:teacherId/transfer',
    handle: ({ user, params, body }) => {
      requireAdmin(user);
      const { school_id: dest, transfer_date: day, external_id, subject } = body;
      requireSchool(user, dest);
      const source = teacherInSchool(params.schoolId, params.teacherId);
      const uid = source.user_id;
      if (!source.is_active || !uid || !db.roles[uid]?.includes('teacher')) throw new ApiError(409, 'Нужен активный профиль с ролью преподавателя');
      if (!external_id?.trim() || !subject?.trim() || !day || day > db.TODAY || dest === params.schoolId) throw new ApiError(422, 'Проверьте школу, код, предмет и дату');
      if (!db.access[uid]?.includes(params.schoolId)) throw new ApiError(409, 'Сначала восстановите доступ к исходной школе');
      if (!db.access[uid].includes(dest) && !db.roles[uid].includes('system_admin') && db.roles[uid].some((r) => MANAGER_ROLES.includes(r))) {
        throw new ApiError(409, 'Сначала отдельно выдайте руководителю доступ к новой школе');
      }
      const target = db.teachers.find((t) => t.user_id === uid && t.school_id === dest);
      if (db.teachers.some((t) => t !== target && t.school_id === dest && t.external_id === external_id)) throw new ApiError(409, 'Этот код уже занят в новой школе');
      const dates = [
        ...db.dailyLogs.filter((l) => l.teacher_id === source.id).map((l) => l.work_date),
        ...db.responses.filter((x) => x.teacher_id === source.id).map((x) => x.assessment_date),
      ];
      const start = source.started_on ?? [source.created_at.slice(0, 10), ...dates].sort()[0];
      if (day < start || day <= source.started_on || (target && (!target.ended_on || day <= target.ended_on))) throw new ApiError(409, 'Проверьте дату перевода');
      if (dates.some((d) => d > day)) throw new ApiError(409, 'В прежней школе есть записи позже даты перевода');
      source.is_active = false;
      source.started_on = start;
      source.ended_on = dates.includes(day) || start === day ? day : dayjs(day).subtract(1, 'day').format('YYYY-MM-DD');
      const next = target ?? { id: db.nextId('T'), school_id: dest, user_id: uid, created_at: now(), _load: 1 };
      if (target) rememberPeriod(target);
      Object.assign(next, { external_id, subject, full_name: source.full_name, is_active: true, started_on: day, ended_on: null });
      if (!target) db.teachers.push(next);
      if (!db.access[uid].includes(dest)) db.access[uid].push(dest);
      return { id: next.id, school_id: dest, started_on: day };
    },
  },
  {
    method: 'POST', path: '/api/v1/schools/:schoolId/teachers',
    handle: ({ user, params, body }) => {
      requireSchool(user, params.schoolId, ['system_admin']);
      if (body.user_id != null && !db.users.some((u) => u.id === body.user_id)) throw new ApiError(404, 'Пользователь не найден');
      if (body.user_id != null && db.teachers.some((t) => t.user_id === body.user_id)) throw new ApiError(409, 'Учётная запись уже связана с педагогом');
      const t = {
        id: db.nextId('T'), school_id: params.schoolId, user_id: body.user_id ?? null, external_id: body.external_id,
        full_name: body.full_name ?? null, subject: body.subject, is_active: true, created_at: now(), _load: 1,
      };
      db.teachers.push(t);
      return teacherOut(t);
    },
  },
  {
    method: 'POST', path: '/api/v1/schools/:schoolId/members',
    handle: ({ user, params, body }) => {
      requireSchool(user, params.schoolId, ['system_admin']);
      if (!db.users.some((u) => u.id === body.user_id)) throw new ApiError(404, 'Пользователь не найден');
      if (Object.keys(body).length !== 1) throw new ApiError(422, 'Передайте только user_id');
      const list = db.access[body.user_id] ?? (db.access[body.user_id] = []);
      if (list.includes(params.schoolId)) throw new ApiError(409, 'Доступ к школе уже выдан');
      list.push(params.schoolId);
      return { id: db.nextId('M'), user_id: body.user_id, school_id: params.schoolId };
    },
  },
  {
    method: 'DELETE', path: '/api/v1/schools/:schoolId/members/:userId',
    handle: ({ user, params }) => {
      requireSchool(user, params.schoolId, ['system_admin']);
      const list = db.access[params.userId] ?? [];
      if (!list.includes(params.schoolId)) throw new ApiError(404, 'Доступ к школе не найден');
      db.access[params.userId] = list.filter((id) => id !== params.schoolId);
      return null;
    },
  },
  {
    method: 'GET', path: '/api/v1/work-types',
    handle: ({ query }) => clone(db.workTypes.filter((w) => query.include_archived === 'true' || w.is_active)),
  },
  {
    method: 'POST', path: '/api/v1/work-types',
    handle: ({ user, body }) => {
      requireAdmin(user);
      if (db.workTypes.some((w) => w.code === body.code)) throw new ApiError(409, 'Вид работы с таким кодом уже существует');
      const w = {
        id: db.nextId('WT'), code: body.code, name: body.name, category_group: body.category_group,
        complexity_weight: Number(body.complexity_weight ?? 0).toFixed(4), requires_comment: Boolean(body.requires_comment),
        is_active: true, description: body.description ?? null, archived_at: null, created_at: now(), updated_at: now(),
      };
      db.workTypes.push(w);
      return clone(w);
    },
  },
  {
    method: 'PATCH', path: '/api/v1/work-types/:id',
    handle: ({ user, params, body }) => {
      requireAdmin(user);
      const w = wtById(params.id);
      if (!w) throw new ApiError(404, 'Вид работы не найден');
      if (['name', 'category_group', 'complexity_weight', 'requires_comment', 'is_active'].some((key) => body[key] === null)) {
        throw new ApiError(422, 'Поле нельзя обнулить');
      }
      Object.assign(w, body, { updated_at: now() });
      if (body.complexity_weight != null) w.complexity_weight = Number(body.complexity_weight).toFixed(4);
      if (body.is_active) w.archived_at = null;
      if (body.is_active === false) w.archived_at ??= now();
      return clone(w);
    },
  },
  {
    method: 'POST', path: '/api/v1/work-types/:id/archive',
    handle: ({ user, params }) => {
      requireAdmin(user);
      const w = wtById(params.id);
      if (!w) throw new ApiError(404, 'Вид работы не найден');
      Object.assign(w, { is_active: false, archived_at: w.archived_at ?? now(), updated_at: now() });
      return clone(w);
    },
  },
  {
    method: 'GET', path: '/api/v1/schools/:schoolId/workload/daily',
    handle: ({ user, params, query }) => {
      requireSchool(user, params.schoolId, FACT_ROLES);
      if (!query.date_from) throw new ApiError(422, 'Нужна дата date_from');
      const own = teacherIdFilter(user, params.schoolId);
      const teacherId = own ?? query.teacher_id;
      if (teacherId) teacherInSchool(params.schoolId, teacherId);
      const sort = query.sort ?? 'date_desc';
      if (!['date_asc', 'date_desc'].includes(sort)) throw new ApiError(422, 'Недопустимая сортировка');
      const to = query.date_to || query.date_from;
      if (query.date_from > to) throw new ApiError(422, 'date_from позже date_to');
      const ts = Object.fromEntries(db.teachers.filter((t) => t.school_id === params.schoolId && (!teacherId || t.id === teacherId)).map((t) => [t.id, t]));
      const rows = db.dailyLogs
        .filter((l) => ts[l.teacher_id] && l.work_date >= query.date_from && l.work_date <= to)
        .map((l) => dailyDict(ts[l.teacher_id], l, Boolean(own)));
      rows.sort((a, b) => (sort === 'date_desc' ? b.work_date.localeCompare(a.work_date) : a.work_date.localeCompare(b.work_date)));
      let completedHours = 0;
      let referenceHours = 0;
      for (const row of rows) {
        row.comparison = null;
        if (row.actual.status !== 'completed') continue;
        const excluded = dayjs(row.work_date).isoWeekday() > 5 || referenceSettings.excluded_day_types.includes(row.day_type);
        row.comparison = compareTime(row.actual.total_hours, excluded ? 0 : referenceSettings.hours_per_day);
        completedHours += row.comparison.hours;
        referenceHours += row.comparison.reference;
      }
      const weekendHours = rows.filter((r) => dayjs(r.work_date).isoWeekday() > 5).reduce((s, r) => s + r.actual.total_hours, 0);
      return {
        ...page(rows, query),
        date_from: query.date_from,
        date_to: to,
        reference_settings: referenceSettings,
        comparison: rows.some((r) => r.comparison) ? compareTime(completedHours, referenceHours) : null,
        summary: {
          actual_hours: rows.reduce((s, r) => s + r.actual.total_hours, 0),
          weekend_hours: weekendHours,
          observed_days: rows.length,
          completed_days: rows.filter((r) => r.actual.status === 'completed').length,
        },
      };
    },
  },
  {
    method: 'POST', path: '/api/v1/schools/:schoolId/workload/daily',
    handle: ({ user, params, body }) => {
      requireSchool(user, params.schoolId, ['teacher']);
      const t = requireOwnTeacher(user, params.schoolId);
      if (body.work_date > surveyDay().format('YYYY-MM-DD')) throw new ApiError(422, 'Нельзя записать нагрузку за будущую дату');
      if (body.work_date < t.started_on) throw new ApiError(403, 'Дата предшествует переводу');
      if (body.teacher_id !== t.id) throw new ApiError(403, 'Можно создавать нагрузку только для себя');
      if (!DAY_TYPES.includes(body.day_type)) throw new ApiError(422, 'Неизвестный вид дня');
      if (db.dailyLogs.some((l) => l.teacher_id === t.id && l.work_date === body.work_date)) throw new ApiError(409, 'Запись за эту дату уже существует');
      validateEntries(body.entries ?? [], body.status, body.day_type);
      const status = body.status ?? 'not_started';
      const log = {
        id: db.nextId('L'), teacher_id: t.id, work_date: body.work_date, day_type: body.day_type, status,
        comment: body.comment ?? null, completed_at: status === 'completed' ? now() : null, completed_by: status === 'completed' ? user.id : null,
        entries: toEntries(body.entries ?? [], user.id), created_at: now(), updated_at: now(),
      };
      db.dailyLogs.push(log);
      return dailyDict(t, log);
    },
  },
  {
    method: 'PATCH', path: '/api/v1/schools/:schoolId/workload/daily/:recordId',
    handle: ({ user, params, body, ifMatch }) => {
      requireSchool(user, params.schoolId, ['teacher']);
      const t = requireOwnTeacher(user, params.schoolId);
      const log = db.dailyLogs.find((l) => l.id === params.recordId);
      if (!log || log.teacher_id !== t.id) throw new ApiError(404, 'Запись не найдена');
      if (log.work_date > surveyDay().format('YYYY-MM-DD')) throw new ApiError(422, 'Нельзя записать нагрузку за будущую дату');
      if (log.work_date < t.started_on) throw new ApiError(403, 'Дата предшествует переводу');
      if (ifMatch != null && ifMatch !== log.updated_at) throw new ApiError(409, 'Запись изменилась');
      if (Object.keys(body).some((key) => !['day_type', 'status', 'comment', 'entries'].includes(key))) {
        throw new ApiError(422, 'Недопустимое поле журнала');
      }
      if (body.day_type === null || body.status === null) throw new ApiError(422, 'Поле нельзя обнулить');
      const status = body.status ?? log.status;
      if (body.entries || status === 'completed') {
        validateEntries(body.entries ?? log.entries, status, body.day_type ?? log.day_type, body.entries != null);
      }
      if (body.entries) {
        log.entries = toEntries(body.entries, user.id);
      }
      for (const k of ['day_type', 'status', 'comment']) if (k in body) log[k] = body[k];
      log.completed_at = log.status === 'completed' ? now() : null;
      log.completed_by = log.status === 'completed' ? user.id : null;
      log.updated_at = now();
      return dailyDict(t, log);
    },
  },
  {
    method: 'GET', path: '/api/v1/schools/:schoolId/surveys',
    handle: ({ user, params, query }) => {
      requireSchool(user, params.schoolId, SURVEY_ROLES);
      const today = surveyDay();
      const scheduled = query.catalog !== 'true' && !isAdmin(user) && hasAny(user, ['teacher']);
      return db.surveys.filter((s) => !scheduled || surveyOpen(s.cadence, today)).map((s) => ({
        ...(scheduled && { available_on: today.format('YYYY-MM-DD'), available_until: today.add(1, 'day').format('YYYY-MM-DD') + 'T00:00:00+03:00' }),
        code: s.code, version: s.version, title: s.title, cadence: s.cadence,
        estimated_minutes: s.estimated_minutes, status: s.status, is_current: s.is_current,
      }));
    },
  },
  {
    method: 'GET', path: '/api/v1/schools/:schoolId/surveys/exports',
    handle: ({ user, params, query, responseType }) => {
      requireSchool(user, params.schoolId, ['head', 'group_head']);
      checkRange(query);
      if (query.teacher_id) teacherInSchool(params.schoolId, query.teacher_id);
      const status = query.status ?? 'approved';
      if (!['approved', 'draft', 'deactivated', 'withdrawn'].includes(status)) throw new ApiError(422, 'Неизвестный статус');
      const responses = db.responses
        .filter((r) => !r.consent_revoked_at && r.school_id === params.schoolId && r.status === status)
        .filter((r) => !query.teacher_id || r.teacher_id === query.teacher_id)
        .filter((r) => !query.survey_code || r.survey_code === query.survey_code)
        .filter((r) => (!query.date_from || r.assessment_date >= query.date_from) && (!query.date_to || r.assessment_date <= query.date_to))
        .sort((a, b) => a.assessment_date.localeCompare(b.assessment_date));
      const { columns, rows } = answerTable(responses);
      const blob = exportBlob(rows, query.format, columns);
      return responseType === 'blob' ? blob : rows;
    },
  },
  {
    method: 'GET', path: '/api/v1/schools/:schoolId/surveys/:code',
    handle: ({ user, params }) => { requireSchool(user, params.schoolId, SURVEY_ROLES); return definition(surveyByCode(params.code)); },
  },
  {
    method: 'GET', path: '/api/v1/schools/:schoolId/surveys/:code/versions/:version',
    handle: ({ user, params }) => { requireSchool(user, params.schoolId, SURVEY_ROLES); return definition(surveyByCode(params.code, params.version)); },
  },
  {
    method: 'POST', path: '/api/v1/schools/:schoolId/survey-responses',
    handle: ({ user, params, body }) => {
      requireSchool(user, params.schoolId, ['teacher']);
      const t = requireOwnTeacher(user, params.schoolId);
      if (body.consent_given !== true) throw new ApiError(422, 'Нужно согласие на обработку ответов');
      const s = surveyByCode(body.survey_code, body.survey_version);
      const today = surveyDay();
      if (!surveyOpen(s.cadence, today)) throw new ApiError(403, 'Сегодня эта анкета недоступна');
      const date = today.format('YYYY-MM-DD');
      const [ps, pe] = db.period(s.cadence, date);
      if (db.responses.some((r) => r.teacher_id === t.id && r.cadence === s.cadence && r.period_start === ps && ['draft', 'approved'].includes(r.status))) {
        throw new ApiError(409, 'Активный ответ на этот период уже существует');
      }
      validateAnswers(s, body.answers);
      const r = {
        id: db.nextId('R'), school_id: params.schoolId, teacher_id: t.id, survey_code: s.code, survey_version: s.version,
        cadence: s.cadence, assessment_date: date, period_start: ps, period_end: pe, comment_reference_date: date,
        status: 'draft', source: body.source ?? 'web_form', consent_given: true, consented_at: now(), approved_at: null,
        lock_version: 1, created_at: now(), updated_at: now(), answers: clone(body.answers), text_analyses: [],
      };
      queueNlp(r, s.questions.filter((x) => x.type === 'long_text' && body.answers[x.id]).map((x) => x.id));
      db.responses.push(r);
      return { ...responseDict(r, true), answers_saved: Object.keys(body.answers).length };
    },
  },
  {
    method: 'GET', path: '/api/v1/schools/:schoolId/survey-responses',
    handle: ({ user, params, query }) => {
      requireSchool(user, params.schoolId, SURVEY_ROLES);
      checkRange(query);
      const own = teacherIdFilter(user, params.schoolId);
      const teacherId = own ?? query.teacher_id;
      if (query.status && !['approved', 'draft', 'deactivated', 'withdrawn'].includes(query.status)) throw new ApiError(422, 'Неизвестный статус');
      const rows = db.responses
        .filter((r) => r.school_id === params.schoolId && (!teacherId || r.teacher_id === teacherId))
        .filter((r) => (!query.survey_code || r.survey_code === query.survey_code) && (!query.status || r.status === query.status))
        .filter((r) => (!query.date_from || r.assessment_date >= query.date_from) && (!query.date_to || r.assessment_date <= query.date_to))
        .sort((a, b) => b.assessment_date.localeCompare(a.assessment_date))
        .map((r) => responseDict(r, findOwnTeacher(user, params.schoolId)?.id === r.teacher_id));
      return page(rows, query);
    },
  },
  {
    method: 'GET', path: '/api/v1/schools/:schoolId/survey-responses/:id',
    handle: ({ user, params }) => {
      requireSchool(user, params.schoolId, SURVEY_ROLES);
      const r = db.responses.find((x) => x.id === params.id && x.school_id === params.schoolId);
      if (!r) throw new ApiError(404, 'Ответ не найден');
      requireTeacherAccess(user, params.schoolId, r.teacher_id);
      return responseDict(r, findOwnTeacher(user, params.schoolId)?.id === r.teacher_id);
    },
  },
  {
    method: 'POST', path: '/api/v1/schools/:schoolId/survey-responses/:id/corrections',
    handle: ({ user, params, body }) => {
      const r = ownResponse(user, params.schoolId, params.id);
      if (r.status !== 'draft') throw new ApiError(409, 'Исправлять можно только черновик опроса');
      if (!body.description?.trim()) throw new ApiError(422, 'Опишите исправление');
      const s = surveyByCode(r.survey_code, r.survey_version);
      const merged = { ...r.answers, ...body.answers };
      validateAnswers(s, merged);
      const changedTexts = s.questions.filter((x) => x.type === 'long_text' && x.id in body.answers && merged[x.id]).map((x) => x.id);
      r.answers = merged;
      r.lock_version += 1;
      r.updated_at = now();
      queueNlp(r, changedTexts);
      return responseDict(r, true);
    },
  },
  {
    method: 'POST', path: '/api/v1/schools/:schoolId/survey-responses/:id/approve',
    handle: ({ user, params, body }) => {
      if (body.status === 'approved') {
        const r = ownResponse(user, params.schoolId, params.id);
        if (r.status !== 'draft') throw new ApiError(409, 'Подтвердить можно только черновик');
        if (r.consent_given !== true) throw new ApiError(409, 'Нельзя отправить анкету без согласия на обработку ответов.');
        Object.assign(r, { status: 'approved', approved_at: now() });
        return responseDict(r, true);
      }
      requireSchool(user, params.schoolId, ['system_admin']);
      const r = db.responses.find((x) => x.id === params.id && x.school_id === params.schoolId);
      if (!r) throw new ApiError(404, 'Ответ не найден');
      if (r.status === 'withdrawn') throw new ApiError(409, 'Анкета уже отозвана');
      r.status = 'deactivated';
      return responseDict(r, findOwnTeacher(user, params.schoolId)?.id === r.teacher_id);
    },
  },
  {
    method: 'GET', path: '/api/v1/schools/:schoolId/survey-analytics/completion',
    handle: ({ user, params, query }) => {
      requireSchool(user, params.schoolId, SURVEY_ROLES);
      if (!query.date_from || !query.date_to) throw new ApiError(422, 'Нужен период');
      checkRange(query);
      const teacherId = teacherIdFilter(user, params.schoolId) ?? query.teacher_id;
      const items = db.teachers
        .filter((t) => t.school_id === params.schoolId && (t.is_active || t.ended_on) && (!teacherId || t.id === teacherId))
        .map((t) => {
          const from = t.started_on || query.date_from > t.created_at.slice(0, 10) ? query.date_from : t.created_at.slice(0, 10);
          const by = { daily: 0, weekly: 0, monthly: 0 };
          for (const r of db.responses) {
            if (r.teacher_id === t.id && r.status === 'approved' && r.assessment_date >= from && r.assessment_date <= query.date_to) by[r.cadence] += 1;
          }
          return { teacher_id: t.id, teacher_key: `key-${t.id.toLowerCase()}`, completed: by.daily + by.weekly + by.monthly, by_cadence: by, expected: expectedSurveys(dayjs(from), dayjs(query.date_to), t) };
        });
      return { date_from: query.date_from, date_to: query.date_to, items };
    },
  },
  {
    method: 'GET', path: '/api/v1/schools/:schoolId/teachers/:teacherId/workload-and-wellbeing',
    handle: ({ user, params, query }) => {
      requireSchool(user, params.schoolId, SURVEY_ROLES);
      checkRange(query);
      requireTeacherAccess(user, params.schoolId, params.teacherId);
      const teacher = teacherInSchool(params.schoolId, params.teacherId);
      const own = findOwnTeacher(user, params.schoolId)?.id === params.teacherId;
      const inRange = (d) => d >= query.date_from && d <= query.date_to;
      const byDate = {};
      const slot = (d) => (byDate[d] ??= { date: d, workload: null, surveys: [] });
      for (const l of db.dailyLogs) {
        if (l.teacher_id === params.teacherId && inRange(l.work_date)) {
          const { actual } = dailyDict(teacher, l, false);
          slot(l.work_date).workload = {
            actual_total_hours: actual.total_hours,
            status: l.status,
            source: 'workload_daily_logs',
            day_type: l.day_type,
            at_school_hours: actual.at_school_hours,
            at_home_hours: actual.at_home_hours,
            other_hours: l.entries.reduce((s, e) => s + (e.location === 'other' ? e.duration_hours : 0), 0),
            entries: l.entries.map(({ work_type_id, duration_hours, location }) => ({
              work_type_id, duration_hours, location,
            })),
          };
        }
      }
      for (const r of db.responses) {
        if (r.teacher_id === params.teacherId && r.status === 'approved' && inRange(r.assessment_date)) slot(r.assessment_date).surveys.push(responseDict(r, own));
      }
      return Object.keys(byDate).sort().map((k) => byDate[k]);
    },
  },
];

function match(pattern, path) {
  const p = pattern.split('/');
  const a = path.split('/');
  if (p.length !== a.length) return null;
  const params = {};
  for (let i = 0; i < p.length; i += 1) {
    if (p[i].startsWith(':')) params[p[i].slice(1)] = decodeURIComponent(a[i]);
    else if (p[i] !== a[i]) return null;
  }
  return params;
}

export async function mockFetch({ method, path, query: rawQuery = {}, body, token, responseType, ifMatch }) {
  await latency();
  const today = dayjs().format('YYYY-MM-DD');
  for (const t of db.teachers) {
    if (t.restore_on && t.restore_on <= today) activateTeacher(t, t.restore_on);
  }
  const query = Object.fromEntries(Object.entries(rawQuery).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)]));
  const cleanPath = path.replace(/\/+$/, '') || '/';
  for (const route of routes) {
    if (route.method !== method) continue;
    const params = match(route.path, cleanPath);
    if (!params) continue;
    const user = route.auth === false ? null : currentUser(token);
    return route.handle({ user, params, query, body: clone(body ?? {}), responseType, ifMatch });
  }
  throw new ApiError(404, `Заглушка не реализована: ${method} ${cleanPath}`);
}

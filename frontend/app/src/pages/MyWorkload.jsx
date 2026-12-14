import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import dayjs from 'dayjs';
import {
  Alert, App, Button, Card, DatePicker, Input, Segmented, Select, Skeleton,
} from 'antd';
import {
  LeftOutlined, RightOutlined, PlusOutlined, DeleteOutlined, EditOutlined, MinusOutlined, MessageOutlined, CheckCircleFilled,
  AudioOutlined, CopyOutlined, DownOutlined, StarFilled, StarOutlined, UnorderedListOutlined,
} from '@ant-design/icons';
import { useSession } from '../session/SessionContext';
import {
  useDailyRange, useSaveDay, useSurveyResponses, useWorkTypes,
} from '../api/queries';
import { workloadApi } from '../api/endpoints';
import { PageHead, StatusTag } from '../components/common';
import { TableSkeleton } from '../components/Skeletons';
import { colors } from '../theme';
import JournalTools from './workload/JournalTools';
import { dayStore, journalKey, readPreferences, writePreferences } from './workload/storage';
import { displayDuration, entryData, PLACES, readDuration, recordToken, splitDuration, sumHours } from './workload/journal';
import './workload/journal.css';

const DAY_TYPES = ['Учебный день', 'Выходной', 'Каникулы', 'Отпуск', 'Больничный', 'Другое'];
const STEP = 0.25;
const fmtDate = (d) => d.format('YYYY-MM-DD');
const rowKeyPrefix = Date.now().toString(36);
let keySeq = 0;
const newKey = () => globalThis.crypto?.randomUUID?.() ?? `row-${rowKeyPrefix}-${keySeq++}`;

const newRow = ({ workTypeId, hours = 1, place = 'school', comment = '' } = {}) => ({
  key: newKey(), workTypeId, ...splitDuration(hours), place, comment,
});

const toEditor = (day, date) => ({
  dayType: day?.day_type ?? (dayjs(date).isoWeekday() > 5 ? 'Выходной' : 'Учебный день'),
  dayComment: day?.actual?.comment ?? '',
  rows: (day?.actual?.entries ?? []).map((entry) => ({
    key: `saved-${entry.id}`, workTypeId: entry.work_type_id, ...splitDuration(entry.duration_hours), place: entry.location, comment: entry.comment ?? '',
  })),
});

const sumRows = (rows) => sumHours(rows.map((row) => readDuration(row) ?? 0));

function groupTypes(workTypes, { favorites, recent }) {
  const active = workTypes.filter((type) => type.is_active);
  const favorite = favorites.map((id) => active.find((type) => type.id === id)).filter(Boolean);
  const lastUsed = recent.filter((id) => !favorites.includes(id)).map((id) => active.find((type) => type.id === id)).filter(Boolean);
  const options = (types) => types.map(({ id, name }) => ({ value: id, label: name }));
  return [
    { label: 'Избранные', options: options(favorite) },
    { label: 'Недавние', options: options(lastUsed) },
    { label: 'Виды работ', options: options(active.filter(({ id }) => !favorites.includes(id) && !recent.includes(id))) },
  ].filter((group) => group.options.length);
}

function WeekStrip({ days, selected, today, onPick }) {
  return (
    <>
      <div className="week-strip" role="group" aria-label="Дни недели">
        {days.map(({ date, status }) => {
          const d = dayjs(date);
          const active = date === selected;
          const statusLabel = status === 'completed' ? 'завершён' : status === 'draft' ? 'черновик' : status === 'not_started' ? 'не начат' : 'нет записи';
          const label = `${d.format('dddd, D MMMM')}, ${statusLabel}`;
          return (
            <button
              key={date}
              type="button"
              aria-label={label}
              aria-pressed={active}
              className={`week-day${active ? ' week-day--active' : ''}${date > today ? ' week-day--off' : ''}`}
              onClick={() => onPick(date)}
              title={label}
            >
              <span className="dow">{d.format('dd')}</span>
              <span className={`dnum${date === today ? ' journal-today' : ''}`}>{d.date()}</span>
              <span className={`dot dot--${status ?? 'none'}`} />
            </button>
          );
        })}
      </div>
      <div className="week-legend">
        <span><span className="dot dot--completed" />завершён</span>
        <span><span className="dot dot--draft" />черновик</span>
        <span><span className="dot dot--none" />нет записи</span>
      </div>
    </>
  );
}

function DayFields({ dayType, onDayType, readOnly, totals }) {
  return (
    <>
      <label className="journal-field journal-day-type">
        Вид дня
        <Select value={dayType} disabled={readOnly} options={DAY_TYPES.map((value) => ({ value, label: value }))} onChange={onDayType} />
      </label>
      <div className="day-totals">
        <div><span>Всего</span><b className="journal-time">{displayDuration(totals.all)}</b></div>
        <div><span>В школе</span><b>{displayDuration(totals.school)}</b></div>
        <div><span>Дома</span><b>{displayDuration(totals.home)}</b></div>
      </div>
    </>
  );
}

function HoursStepper({ row, disabled, onChange }) {
  const value = readDuration(row);
  if (disabled) return <b className="journal-time entry-duration">{displayDuration(value ?? 0)}</b>;
  return (
    <div className="stepper entry-duration" role="group" aria-label="Длительность работы">
      <Button type="text" icon={<MinusOutlined />} aria-label="Уменьшить на 15 минут" disabled={value == null || value <= STEP} onClick={() => onChange(splitDuration(value - STEP))} />
      <Input aria-label="Часы" value={row.hourText} suffix="ч" inputMode="numeric" maxLength={2}
        status={value == null ? 'warning' : undefined} onChange={(event) => onChange({ hourText: event.target.value })} />
      <Input aria-label="Минуты" value={row.minuteText} suffix="мин" inputMode="decimal" maxLength={6}
        status={value == null ? 'warning' : undefined} onChange={(event) => onChange({ minuteText: event.target.value })} />
      <Button type="text" icon={<PlusOutlined />} aria-label="Увеличить на 15 минут" disabled={value == null || value > 24 - STEP} onClick={() => onChange(splitDuration(value + STEP))} />
    </div>
  );
}

function EntryCard({ row, workTypes, options, favorite, readOnly, onChange, onWorkType, onFavorite, onRemove }) {
  const [showComment, setShowComment] = useState(Boolean(row.comment));
  const wt = workTypes.find((w) => w.id === row.workTypeId);
  const needComment = wt?.requires_comment;
  const visibleOptions = row.workTypeId && !wt?.is_active
    ? [{ value: row.workTypeId, label: `${wt?.name ?? 'Неизвестный вид работы'} (архив)`, disabled: true }, ...options]
    : options;
  return (
    <div className="entry-card">
      <div className="entry-row">
        <Select
          aria-label="Вид работы"
          value={row.workTypeId}
          options={visibleOptions}
          disabled={readOnly}
          showSearch
          optionFilterProp="label"
          placeholder="Вид работы"
          onChange={onWorkType}
          className="entry-type"
        />
        <HoursStepper row={row} disabled={readOnly} onChange={onChange} />
        <Segmented aria-label="Где" options={PLACES} value={row.place} disabled={readOnly} onChange={(place) => onChange({ place })} className="entry-place" block />
        {!readOnly && (
          <div className="entry-actions">
            {wt?.is_active && <Button type="text" icon={favorite ? <StarFilled /> : <StarOutlined />}
              aria-label={favorite ? 'Убрать из избранных' : 'Добавить в избранные'} aria-pressed={favorite}
              className={favorite ? 'icon-on' : undefined} onClick={onFavorite} />}
            {!needComment && (
              <Button
                type="text"
                icon={<MessageOutlined />}
                aria-label="Комментарий к работе"
                aria-pressed={showComment}
                className={showComment ? 'icon-on' : undefined}
                onClick={() => setShowComment(!showComment)}
              />
            )}
            <Button type="text" icon={<DeleteOutlined />} aria-label="Удалить работу" onClick={onRemove} />
          </div>
        )}
      </div>
      {(showComment || needComment || (readOnly && row.comment)) && (
        <Input
          aria-label="Комментарий к работе"
          value={row.comment}
          maxLength={3000}
          disabled={readOnly}
          placeholder={needComment ? 'Что делали — обязательно' : 'Комментарий'}
          status={needComment && !row.comment.trim() && !readOnly ? 'warning' : undefined}
          onChange={(e) => onChange({ comment: e.target.value })}
        />
      )}
    </div>
  );
}

function WeekSummary({ days, items, summary, selected }) {
  const byDate = Object.fromEntries(items.map((r) => [r.work_date, r.actual]));
  const max = Math.max(10, ...items.map((r) => r.actual.total_hours));
  const home = sumHours(items.map((r) => r.actual.at_home_hours));
  return (
    <Card size="small" style={{ marginBottom: 12 }}>
      <div className="wk-head">
        <h2>Неделя</h2>
        <span className="muted">{days.length && `${dayjs(days[0].date).format('D MMM')} – ${dayjs(days[6].date).format('D MMM')}`}</span>
      </div>
      <div className="wk-bars" role="img" aria-label={`За неделю ${displayDuration(summary.actual_hours)}`}>
        {days.map(({ date }) => {
          const a = byDate[date];
          const total = a?.total_hours ?? 0;
          const atHome = a?.at_home_hours ?? 0;
          return (
            <div key={date} className={`wk-col${date === selected ? ' wk-col--on' : ''}`} title={`${dayjs(date).format('D MMMM')}: ${a ? displayDuration(total) : 'нет записи'}`}>
              <span className="wk-val">{a ? displayDuration(total) : ''}</span>
              <div className="wk-bar">
                <span style={{ height: `${(atHome / max) * 100}%`, background: '#F0BE8C' }} />
                <span style={{ height: `${((total - atHome) / max) * 100}%`, background: colors.fact }} />
              </div>
              <span className="wk-day">{dayjs(date).format('dd')}</span>
            </div>
          );
        })}
      </div>
      <div className="wk-totals">
        <div><span>Всего</span><b className="journal-time">{displayDuration(summary.actual_hours)}</b></div>
        <div><span>Дома</span><b>{displayDuration(home)}</b></div>
        <div><span>В выходные</span><b>{displayDuration(summary.weekend_hours)}</b></div>
      </div>
    </Card>
  );
}

function TodaySurvey({ schoolId, today }) {
  const q = useSurveyResponses(schoolId, { dateFrom: today, dateTo: today, surveyCode: 'daily_checkin', pageSize: 5 });
  const r = q.data?.items.find((x) => ['draft', 'approved'].includes(x.status));
  const state = r?.status === 'approved' ? 'done' : r ? 'draft' : 'none';
  return (
    <Card size="small" className={`today-survey today-survey--${state}`}>
      {q.isPending ? <Skeleton active title={false} paragraph={{ rows: 2 }} /> : (
        <div className="today-survey-body">
          {state === 'done' && <CheckCircleFilled className="today-survey-icon" aria-hidden />}
          <div style={{ flex: 1, minWidth: 0 }}>
            <b>{state === 'done' ? 'Анкета за сегодня отправлена' : state === 'draft' ? 'Анкета за сегодня — черновик' : 'Как вы сегодня?'}</b>
            <div className="muted">{state === 'done' ? 'Спасибо за ответы!' : 'Ежедневная анкета, около 2 минут.'}</div>
          </div>
          <Link to={state === 'done' ? `/history/${r.id}` : '/my/surveys'}>
            <Button type={state === 'done' ? 'default' : 'primary'}>{state === 'done' ? 'Ответы' : state === 'draft' ? 'Дописать' : 'Заполнить'}</Button>
          </Link>
        </div>
      )}
    </Card>
  );
}

function sameEntries(a, b) {
  const order = (entries) => entries.map((entry) => JSON.stringify([
    entry.work_type_id, entry.duration_hours, entry.location, entry.comment ?? null,
  ])).sort();
  return JSON.stringify(order(a)) === JSON.stringify(order(b));
}

function WorkloadDay({ startedOn, userId, schoolId, teacherId, date, today, pickDate }) {
  const { message, modal } = App.useApp();
  const key = journalKey('day', userId, schoolId, teacherId, date);
  const preferencesKey = journalKey('preferences', userId, schoolId);
  const store = dayStore(key);
  const { draft, saving, stored, confirmed } = useSyncExternalStore(store.subscribe, store.snapshot);
  const [preferences, setPreferences] = useState(() => readPreferences(preferencesKey));
  const [editingComplete, setEditingComplete] = useState(false);
  const [tool, setTool] = useState(null);
  const [conflict, setConflict] = useState(null);
  const mounted = useRef(false);

  const weekStart = dayjs(date).startOf('isoWeek');
  const week = useDailyRange(schoolId, { dateFrom: fmtDate(weekStart), dateTo: fmtDate(weekStart.add(6, 'day')), teacherId });
  const workTypesQ = useWorkTypes({ includeArchived: true });
  const save = useSaveDay(schoolId);
  const workTypes = workTypesQ.data ?? [];
  const weekReady = Boolean(week.data && !week.isPlaceholderData);
  const queried = weekReady ? week.data.items.find((item) => item.work_date === date) ?? null : undefined;
  const day = confirmed && (queried === undefined || recordToken(queried) === confirmed.previous)
    ? confirmed.record : queried;
  const status = day?.actual?.status;
  const isFuture = date > today;
  const beforeTransfer = startedOn && date < startedOn;
  const readOnly = beforeTransfer || isFuture || (status === 'completed' && !editingComplete && !draft);
  const loading = (day === undefined && !draft) || workTypesQ.isPending;
  const editor = draft?.editor ?? toEditor(day, date);
  const { rows, dayType, dayComment } = editor;
  const totals = {
    all: sumRows(rows),
    school: sumRows(rows.filter((row) => row.place === 'school')),
    home: sumRows(rows.filter((row) => row.place === 'home')),
  };
  const grouped = useMemo(() => groupTypes(workTypes, preferences), [workTypes, preferences]);
  const strip = Array.from({ length: 7 }, (_, index) => {
    const dayKey = fmtDate(weekStart.add(index, 'day'));
    return { date: dayKey, status: dayKey === date ? status : week.data?.items.find((item) => item.work_date === dayKey)?.actual?.status };
  });

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const needsUnloadWarning = Boolean(draft || saving);
  useEffect(() => {
    if (!needsUnloadWarning) return;
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [needsUnloadWarning]);

  const touch = (update) => {
    const current = store.snapshot().draft;
    store.update({
      draft: {
        base: current ? current.base : recordToken(day),
        editor: update(current?.editor ?? editor),
        revision: (current?.revision ?? 0) + 1,
      },
    });
  };

  const changeRow = (rowKey, patch) => touch((value) => ({
    ...value, rows: value.rows.map((row) => (row.key === rowKey ? { ...row, ...patch } : row)),
  }));

  const savePreferences = (update) => {
    const value = update(readPreferences(preferencesKey));
    if (!writePreferences(preferencesKey, value)) message.warning('Настройки доступны до перезагрузки страницы');
    setPreferences(value);
  };

  const remember = (ids) => {
    if (ids.length) savePreferences((value) => ({ ...value, recent: [...new Set([...ids, ...value.recent])].slice(0, 6) }));
  };

  const toggleFavorite = (id) => savePreferences((value) => ({
    ...value, favorites: value.favorites.includes(id) ? value.favorites.filter((favorite) => favorite !== id) : [...value.favorites, id],
  }));

  const applyWorks = (entries, mode) => {
    const additions = entries.map(newRow);
    touch((value) => ({ ...value, rows: mode === 'replace' ? additions : [...value.rows, ...additions] }));
    remember(additions.map((row) => row.workTypeId));
  };

  const entries = rows.map(entryData);
  const missingWorkType = entries.some((entry) => !entry.work_type_id);
  const invalidDuration = entries.some((entry) => entry.duration_hours == null);
  const missingComment = rows.some((row) => workTypes.find((type) => type.id === row.workTypeId)?.requires_comment && !row.comment.trim());
  const inactiveType = entries.some((entry) => !workTypes.some((type) => type.is_active && type.id === entry.work_type_id));
  const templateIssue = !rows.length || inactiveType || invalidDuration || totals.all > 24
    ? 'Для шаблона добавьте работы с активными видами и допустимой длительностью.' : null;

  const addTemplate = (name) => {
    const template = {
      id: newKey(),
      name,
      rows: entries.map((entry) => ({ workTypeId: entry.work_type_id, hours: entry.duration_hours, place: entry.location })),
    };
    savePreferences((value) => ({ ...value, templates: [...value.templates, template] }));
  };

  const submit = async (complete) => {
    if (store.snapshot().saving || day === undefined || conflict || readOnly) return;
    if (missingWorkType) { message.warning('Выберите вид работы в каждой строке'); return; }
    if (invalidDuration) { message.warning('Проверьте часы и минуты. Минут должно быть меньше 60, длительность работы — от 0 до 24 часов'); return; }
    if (missingComment) { message.warning('Добавьте обязательные комментарии к работам'); return; }
    if (totals.all > 24) { message.warning('За день не может быть больше 24 часов'); return; }
    if (complete && !rows.length && dayType === 'Учебный день') { message.warning('Добавьте хотя бы одну работу или поменяйте вид дня'); return; }

    const base = draft ? draft.base : recordToken(day);
    const revision = draft?.revision;
    const nextStatus = complete ? 'completed' : 'draft';
    store.update({ saving: nextStatus });
    try {
      const latest = await workloadApi.daily(schoolId, { dateFrom: date, dateTo: date, teacherId });
      if (!mounted.current) return;
      const latestDay = latest.items.find((item) => item.work_date === date) ?? null;
      if (recordToken(latestDay) !== base) {
        if (!store.snapshot().draft) store.update({ draft: { base, editor, revision: 1 } });
        setConflict({ day: latestDay });
        return;
      }

      const unchanged = latestDay && sameEntries(entries, latestDay.actual.entries);
      if (!unchanged && inactiveType) {
        message.warning('Замените или удалите архивные виды работ');
        return;
      }
      const body = {
        day_type: dayType,
        status: nextStatus,
        comment: dayComment.trim() || null,
        ...(unchanged ? {} : { entries }),
      };
      const result = await save.mutateAsync(latestDay
        ? { recordId: latestDay.actual.id, body }
        : { body: { ...body, teacher_id: teacherId, work_date: date } });
      const current = store.snapshot().draft;
      store.update({
        confirmed: { previous: base, record: result },
        draft: !current || current.revision === revision ? null : { ...current, base: recordToken(result) },
      });
      if (mounted.current) {
        setEditingComplete(false);
        message.success(complete ? status === 'completed' ? 'Правки сохранены' : 'День завершён' : 'Черновик сохранён');
      }
    } catch (error) {
      if (mounted.current) message.error(error.message);
    } finally {
      store.update({ saving: null });
    }
  };

  const resolveConflict = (keepChanges) => {
    const newBase = recordToken(conflict.day);
    store.update({
      confirmed: { previous: recordToken(queried), record: conflict.day },
      draft: keepChanges && draft ? { ...draft, base: newBase } : null,
    });
    setConflict(null);
  };

  const discardDraft = () => modal.confirm({
    title: 'Удалить правки из этой вкладки?',
    content: 'Откроется версия журнала, полученная с сервера.',
    okText: 'Удалить правки',
    cancelText: 'Остаться',
    okButtonProps: { danger: true },
    onOk: () => {
      if (store.snapshot().saving || store.snapshot().draft !== draft) return;
      if (conflict) resolveConflict(false);
      else store.update({ draft: null });
      setEditingComplete(false);
    },
  });

  const dayStatus = status ? <StatusTag status={status} /> : <span className="journal-muted">Нет записи</span>;
  const dayFields = <DayFields dayType={dayType} readOnly={readOnly} totals={totals}
    onDayType={(value) => touch((current) => ({ ...current, dayType: value }))} />;

  return (
    <div className={`page page--work journal${!readOnly && !loading ? ' page--with-footer' : ''}`}>
      <PageHead title="Моя нагрузка" sub="Сколько времени фактически заняла каждая работа" />
      <div className="work-grid">
        <div className="work-left">
          <Card size="small" className="journal-card journal-calendar">
            <div className="date-nav">
              <Button type="text" icon={<LeftOutlined />} aria-label="Предыдущая неделя" onClick={() => pickDate(fmtDate(dayjs(date).subtract(1, 'week')))} />
              <DatePicker value={dayjs(date)} onChange={(value) => value && pickDate(fmtDate(value))} format="D MMMM YYYY"
                allowClear={false} variant="borderless" inputReadOnly suffixIcon={null} className="date-nav-picker" aria-label="Выбрать дату" />
              <Button type="text" icon={<RightOutlined />} aria-label="Следующая неделя" onClick={() => pickDate(fmtDate(dayjs(date).add(1, 'week')))} />
            </div>
            {!weekReady && week.isFetching ? <Skeleton.Input active block style={{ height: 56 }} /> : <WeekStrip days={strip} selected={date} today={today} onPick={pickDate} />}
            {!loading && (
              <details className="journal-compact-summary">
                <summary>
                  <span>Итого <b className="journal-time">{displayDuration(totals.all)}</b></span>
                  {dayStatus}
                  <DownOutlined aria-hidden />
                </summary>
                <div className="journal-compact-fields">{dayFields}</div>
              </details>
            )}
          </Card>

          {loading && !week.isError && !workTypesQ.isError && <Card><TableSkeleton rows={6} /></Card>}
          {week.isError && <Alert className="journal-card" type="error" showIcon message="Не удалось загрузить журнал"
            action={<Button onClick={() => week.refetch()}>Повторить</Button>} />}
          {workTypesQ.isError && <Alert className="journal-card" type="error" showIcon message="Не удалось загрузить виды работ"
            action={<Button onClick={() => workTypesQ.refetch()}>Повторить</Button>} />}
          {!loading && (
            <Card size="small" className="journal-card journal-desktop-day">
              <div className="day-head">
                <h2>{dayjs(date).format('dddd, D MMMM')}</h2>
                {dayStatus}
              </div>
              {dayFields}
            </Card>
          )}
        </div>

        {!loading && (
          <div className="work-right">
            {beforeTransfer && <Alert className="journal-card" type="info" message="Дата до начала текущего периода работы. Доступен только просмотр." />}
            {isFuture && <Alert className="journal-card" type="info" showIcon message="День можно заполнить, когда он наступит." />}
            {conflict && (
              <Alert className="journal-card" type="warning" showIcon message="Журнал на сервере изменился" description={(
                <div className="journal-conflict">
                  <p>{conflict.day
                    ? `Серверная версия: ${displayDuration(conflict.day.actual.total_hours)} за день`
                    : 'На сервере пока нет записи за этот день.'}</p>
                  {conflict.day?.actual.entries.length > 0 && (
                    <ul className="journal-tool-list">
                      {conflict.day.actual.entries.map((entry) => (
                        <li key={entry.id}><span>{workTypes.find((type) => type.id === entry.work_type_id)?.name ?? 'Архивная работа'}</span><b>{displayDuration(entry.duration_hours)}</b></li>
                      ))}
                    </ul>
                  )}
                  {conflict.day?.actual.comment && <p>{conflict.day.actual.comment}</p>}
                  <div className="journal-dialog-actions">
                    <Button onClick={() => resolveConflict(false)}>Открыть серверную версию</Button>
                    <Button onClick={() => resolveConflict(true)}>Оставить мой черновик</Button>
                  </div>
                </div>
              )} />
            )}
            <div className="entries-head">
              <h2>Что делали</h2>
              {!beforeTransfer && !isFuture && readOnly && <Button icon={<EditOutlined />} onClick={() => setEditingComplete(true)}>Изменить</Button>}
              {draft && !readOnly && !conflict && day !== undefined && <Button type="link" disabled={Boolean(saving)} onClick={discardDraft}>Сбросить правки</Button>}
            </div>
            {!readOnly && (
              <div className="journal-shortcuts" role="group" aria-label="Заполнение журнала">
                <Button icon={<CopyOutlined />} aria-label="Скопировать день" onClick={() => setTool('copy')}>
                  <span className="journal-tool-wide">Скопировать день</span><span className="journal-tool-compact">Копия дня</span>
                </Button>
                <Button icon={<UnorderedListOutlined />} onClick={() => setTool('templates')}>Шаблоны</Button>
                <Button icon={<AudioOutlined />} aria-label="Записать фразой" onClick={() => setTool('phrase')}>
                  <span className="journal-tool-wide">Записать фразой</span><span className="journal-tool-compact">По фразе</span>
                </Button>
              </div>
            )}
            {!rows.length && <p className="journal-muted">{readOnly ? 'Работы не внесены.' : 'Добавьте работу или перенесите работы из другого дня.'}</p>}
            <div className="entries">
              {rows.map((row) => (
                <EntryCard key={row.key} row={row} workTypes={workTypes} options={grouped} readOnly={readOnly}
                  favorite={preferences.favorites.includes(row.workTypeId)}
                  onChange={(patch) => changeRow(row.key, patch)}
                  onWorkType={(id) => { changeRow(row.key, { workTypeId: id }); remember([id]); }}
                  onFavorite={() => toggleFavorite(row.workTypeId)}
                  onRemove={() => touch((value) => ({ ...value, rows: value.rows.filter((entry) => entry.key !== row.key) }))} />
              ))}
            </div>
            {!readOnly && (
              <Button block icon={<PlusOutlined />} className="btn-dashed-primary journal-add"
                onClick={() => touch((value) => ({ ...value, rows: [...value.rows, newRow()] }))}>
                Добавить работу
              </Button>
            )}
            <div className="day-note">
              <label htmlFor="day-comment" className="day-note-head">
                <MessageOutlined aria-hidden />
                <span><b>Как прошёл день?</b><span>Что отняло больше всего сил, что помешало или помогло. Необязательно.</span></span>
              </label>
              <Input.TextArea id="day-comment" autoSize={{ minRows: 3, maxRows: 10 }} maxLength={3000} showCount={!readOnly}
                disabled={readOnly} value={dayComment} placeholder={readOnly ? 'Без комментария' : 'Например, три контрольные подряд'}
                onChange={(event) => touch((value) => ({ ...value, dayComment: event.target.value }))} />
            </div>
            <p className="journal-muted">Длительность в астрономических часах. За день — до 24 ч.</p>
            {!readOnly && (
              <div className="sticky-footer journal-footer">
                <div className="sticky-footer-inner">
                  <span className="journal-save-status" role="status">
                    {saving ? 'Сохраняем…' : draft ? stored ? 'Правки в этой вкладке до закрытия или выхода' : 'Правки в памяти до перезагрузки' : <><span>Итого </span><b className="journal-time">{displayDuration(totals.all)}</b></>}
                  </span>
                  <div className="sticky-footer-btns">
                    {status !== 'completed' && <Button loading={saving === 'draft'} disabled={Boolean(saving || conflict) || day === undefined} onClick={() => submit(false)}>Сохранить черновик</Button>}
                    <Button type="primary" loading={saving === 'completed'} disabled={Boolean(saving || conflict) || day === undefined} onClick={() => submit(true)}>
                      {status === 'completed' ? 'Сохранить правки' : 'Завершить день'}
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="work-extra">
          {weekReady && <WeekSummary days={strip} items={week.data.items} summary={week.data.summary} selected={date} />}
          <TodaySurvey schoolId={schoolId} today={today} />
        </div>
      </div>
      {tool && !readOnly && (
        <JournalTools key={tool} kind={tool} onClose={() => setTool(null)} date={date} today={today} schoolId={schoolId} teacherId={teacherId}
          workTypes={workTypes} existingRows={rows.length} existingHours={totals.all} existingInvalid={invalidDuration} onApply={applyWorks}
          templates={preferences.templates} templateIssue={templateIssue} onAdd={addTemplate}
          onRemove={(id) => savePreferences((value) => ({ ...value, templates: value.templates.filter((template) => template.id !== id) }))} />
      )}
    </div>
  );
}

export default function MyWorkload() {
  const { user, school, teacherId } = useSession();
  const [params, setParams] = useSearchParams();
  const today = fmtDate(dayjs());
  const parameter = params.get('date');
  const candidate = dayjs(parameter);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(parameter ?? '') && candidate.isValid() && fmtDate(candidate) === parameter
    ? parameter : today;
  const pickDate = (value) => {
    if (date === value) return;
    const next = new URLSearchParams(params);
    next.set('date', value);
    setParams(next);
  };

  if (!teacherId || !user || !school) {
    return (
      <div className="page page--work journal">
        <PageHead title="Моя нагрузка" />
        <Alert type="warning" showIcon message="Учётная запись не связана с профилем педагога в этой школе" description="Попросите администратора связать аккаунт с вашей карточкой педагога." />
      </div>
    );
  }

  return <WorkloadDay startedOn={school.started_on} key={journalKey(user.id, school.id, teacherId, date)} userId={user.id} schoolId={school.id} teacherId={teacherId}
    date={date} today={today} pickDate={pickDate} />;
}

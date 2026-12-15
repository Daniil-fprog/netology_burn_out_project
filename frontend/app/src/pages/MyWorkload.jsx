import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import dayjs from 'dayjs';
import {
  Alert, App, Button, Card, DatePicker, Input, InputNumber, Modal, Segmented, Select, Skeleton,
} from 'antd';
import {
  LeftOutlined, RightOutlined, PlusOutlined, DeleteOutlined, MinusOutlined, MessageOutlined, ArrowLeftOutlined,
  ThunderboltOutlined, DownOutlined, StarFilled, StarOutlined,
} from '@ant-design/icons';
import { useSession } from '../session/SessionContext';
import {
  useDailyRange, useSaveDay, useWorkTypes,
} from '../api/queries';
import { workloadApi } from '../api/endpoints';
import { PageHead, StatusTag } from '../components/common';
import { useTour } from '../components/SiteTour';
import { TableSkeleton } from '../components/Skeletons';
import { colors } from '../theme';
import JournalTools, { QuickFill } from './workload/JournalTools';
import { suggestedTemplates } from './workload/schedule';
import { dayStore, journalKey, readPreferences, writePreferences } from './workload/storage';
import { displayDuration, durationError, entryData, lessonTime, sumRows, PLACES, readDuration, recordToken, splitDuration, sumHours } from './workload/journal';
import './workload/journal.css';
import DaySummary, { DaySurvey } from './workload/DaySummary';

const DAY_TYPES = ['Учебный день', 'Выходной', 'Каникулы', 'Отпуск', 'Больничный', 'Другое'];
const STEP = 0.25;
const fmtDate = (d) => d.format('YYYY-MM-DD');
const rowKeyPrefix = Date.now().toString(36);
let keySeq = 0;
const newKey = () => globalThis.crypto?.randomUUID?.() ?? `row-${rowKeyPrefix}-${keySeq++}`;

const newRow = ({ workTypeId, hours, place = 'school', comment = '' } = {}) => ({
  key: newKey(), workTypeId, place, comment,
  ...(hours != null ? splitDuration(hours) : { hourText: '', minuteText: '' }),
});

const toEditor = (day, date) => ({
  dayType: day?.day_type ?? (dayjs(date).isoWeekday() > 5 ? 'Выходной' : 'Учебный день'),
  dayComment: day?.actual?.comment ?? '',
  rows: (day?.actual?.entries ?? []).map((entry) => ({
    key: `saved-${entry.id}`, workTypeId: entry.work_type_id, ...splitDuration(entry.duration_hours), place: entry.location, comment: entry.comment ?? '',
  })),
});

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
          const statusLabel = status === 'local' ? 'правки в этой вкладке' : status === 'completed' ? 'завершён' : status === 'draft' ? 'черновик' : status === 'not_started' ? 'не начат' : 'нет записи';
          const label = `${d.format('dddd, D MMMM')}, ${statusLabel}`;
          return (
            <button
              key={date}
              type="button"
              aria-label={label}
              aria-pressed={active}
              className={`week-day${active ? ' week-day--active' : ''}${date > today ? ' week-day--off' : ''}`}
              disabled={date > today}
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
        {days.some(({ status }) => status === 'local') && <span><span className="dot dot--local" />в этой вкладке</span>}
        <span><span className="dot dot--none" />нет записи</span>
      </div>
    </>
  );
}

function DayFields({ dayType, onDayType, readOnly, totals }) {
  return (
    <>
      {readOnly ? <div className="journal-day-type">{dayType}</div> : <label className="journal-field journal-day-type">
        Вид дня
        <Select value={dayType} options={DAY_TYPES.map((value) => ({ value, label: value }))} onChange={onDayType} />
      </label>}
      <div className="day-totals">
        <div><span>Всего</span><b className="journal-time">{displayDuration(totals.all)}</b></div>
        <div><span>В школе</span><b>{displayDuration(totals.school)}</b></div>
        <div><span>Дома</span><b>{displayDuration(totals.home)}</b></div>
        {totals.other > 0 && <div><span>Другое</span><b>{displayDuration(totals.other)}</b></div>}
      </div>
    </>
  );
}

function DayReview({ rows, workTypes, dayComment, total }) {
  return (
    <div className="journal-review">
      {rows.length > 0 ? (
        <ul>
          {rows.map((row) => {
            const type = workTypes.find((item) => item.id === row.workTypeId);
            return (
              <li key={row.key}>
                <b>{type?.name ?? 'Архивная работа'}</b>
                <span className="review-place">{PLACES.find((place) => place.value === row.place)?.label}</span>
                <b className="journal-time">{displayDuration(readDuration(row))}</b>
                {row.comment && <p>{row.comment}</p>}
              </li>
            );
          })}
        </ul>
      ) : <p className="journal-muted">Работы не внесены.</p>}
      <div className="review-total"><span>Итого за день</span><b>{displayDuration(total)}</b></div>
      {dayComment && <div className="review-comment"><b>Комментарий к дню</b><p>{dayComment}</p></div>}
    </div>
  );
}

function HoursStepper({ row, onChange, lessons }) {
  const value = readDuration(row);
  const byCount = lessons && row.lessonCount != null;
  const manual = (patch) => onChange({ ...patch, lessonCount: null, lessonMinutes: null, previousTime: null });
  const toggleLessons = () => {
    if (byCount) manual(value == null ? row.previousTime : {});
    else onChange({ ...lessonTime('', 45), previousTime: { hourText: row.hourText, minuteText: row.minuteText } });
  };
  return (
    <div className="entry-duration">
      {byCount ? (
        <div className="lesson-fields">
          <label>Уроков
            <InputNumber aria-label="Количество уроков" min={1} max={1440} precision={0} placeholder="5"
              value={row.lessonCount || null} onChange={(count) => onChange(lessonTime(count ?? '', row.lessonMinutes))} />
          </label>
          <span>×</span>
          <label>Минут в уроке
            <InputNumber aria-label="Минут в уроке" min={1} max={1440} precision={0} placeholder="45"
              value={row.lessonMinutes || null} onChange={(minutes) => onChange(lessonTime(row.lessonCount, minutes ?? ''))} />
          </label>
        </div>
      ) : (
        <div className="stepper" role="group" aria-label="Длительность работы">
          <Button type="text" icon={<MinusOutlined />} title="Минус 15 минут" aria-label="Уменьшить на 15 минут" disabled={value == null || value <= STEP} onClick={() => manual(splitDuration(value - STEP))} />
          <Input aria-label="Часы" value={row.hourText} suffix="ч" placeholder="0" inputMode="numeric" maxLength={2}
            onChange={(event) => manual({ hourText: event.target.value })} />
          <Input aria-label="Минуты" value={row.minuteText} suffix="мин" placeholder="00" inputMode="decimal" maxLength={6}
            onChange={(event) => manual({ minuteText: event.target.value })} />
          <Button type="text" icon={<PlusOutlined />} title="Плюс 15 минут" aria-label="Увеличить на 15 минут" disabled={(value ?? 0) > 24 - STEP} onClick={() => manual(splitDuration((value ?? 0) + STEP))} />
        </div>
      )}
      <div className="time-options">
        {byCount ? <>
          {[40, 45].map((min) => <Button key={min} size="small" aria-pressed={row.lessonMinutes === min}
            onClick={() => onChange(lessonTime(row.lessonCount, min))}>{min} мин</Button>)}
          {value && <b className="journal-time">{displayDuration(value)}</b>}
        </> : [15, 30, 45, 60].map((min) => (
          <Button key={min} size="small" aria-pressed={value === min / 60} onClick={() => manual(splitDuration(min / 60))}>{displayDuration(min / 60)}</Button>
        ))}
      </div>
      {lessons && <Button type="link" size="small" onClick={toggleLessons}>
        {byCount ? 'Ввести время вручную' : 'Указать число уроков'}
      </Button>}
    </div>
  );
}

function EntryCard({ row, workTypes, options, favorite, openPicker, validate, onChange, onWorkType, onFavorite, onRemove }) {
  const [showComment, setShowComment] = useState(Boolean(row.comment));
  const timeError = validate && durationError(row);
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
          virtual={false}
          autoFocus={openPicker}
          defaultOpen={openPicker}
          status={validate && !row.workTypeId ? 'error' : undefined}
          value={row.workTypeId}
          options={visibleOptions}
          showSearch
          optionFilterProp="label"
          placeholder="Вид работы"
          onChange={onWorkType}
          className="entry-type"
        />
        <HoursStepper lessons={wt?.code === 'lessons'} row={row} onChange={onChange} />
        <Segmented aria-label="Где" options={PLACES} value={row.place} onChange={(place) => onChange({ place })} className="entry-place" block />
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
      </div>
      {validate && !row.workTypeId && <span className="entry-error">Выберите вид работы</span>}
      {timeError && <span className="entry-error">{timeError}</span>}
      {(showComment || needComment) && (
        <Input
          aria-label="Комментарий к работе"
          value={row.comment}
          maxLength={3000}
          placeholder={needComment ? 'Что делали — обязательно' : 'Комментарий'}
          status={needComment && !row.comment.trim() ? 'warning' : undefined}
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

function sameEntries(a, b) {
  const order = (entries) => entries.map((entry) => JSON.stringify([
    entry.work_type_id, entry.duration_hours, entry.location, entry.comment ?? null,
  ])).sort();
  return JSON.stringify(order(a)) === JSON.stringify(order(b));
}

function WorkloadDay({ startedOn, archived, userId, schoolId, teacherId, date, today, pickDate }) {
  const { message, modal } = App.useApp();
  const storeFor = (value) => dayStore(journalKey('day', userId, schoolId, teacherId, value));
  const preferencesKey = journalKey('preferences', userId, schoolId);
  const store = storeFor(date);
  const { draft: localDraft, restored, saving, stored, confirmed } = useSyncExternalStore(store.subscribe, store.snapshot);
  const [preferences, setPreferences] = useState(() => readPreferences(preferencesKey));
  const [editingComplete, setEditingComplete] = useState(false);
  const [openKey, setOpenKey] = useState(null);
  const [validate, setValidate] = useState(false);
  const [removed, setRemoved] = useState(null);
  useEffect(() => {
    if (!removed) return;
    const timer = setTimeout(() => setRemoved(null), 7000);
    return () => clearTimeout(timer);
  }, [removed]);
  const [tool, setTool] = useState(null);
  const [saveConflict, setConflict] = useState(null);
  const [retryStatus, setRetryStatus] = useState(null);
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
  const blocked = archived || beforeTransfer || isFuture;
  const draft = blocked ? null : localDraft;
  const conflict = saveConflict ?? (draft && day !== undefined && !saving && draft.base !== recordToken(day) ? { day } : null);
  const touring = useTour()?.active;
  const readOnly = blocked || (status === 'completed' && !editingComplete && !draft && !touring);
  const loading = (day === undefined && !draft) || workTypesQ.isPending;
  const editor = draft?.editor ?? toEditor(day, date);
  const { rows, dayType, dayComment } = editor;
  const totals = {
    all: sumRows(rows),
    school: sumRows(rows.filter((row) => row.place === 'school')),
    home: sumRows(rows.filter((row) => row.place === 'home')),
    other: sumRows(rows.filter((row) => row.place === 'other')),
  };
  const grouped = useMemo(() => groupTypes(workTypes, preferences), [workTypes, preferences]);
  const suggestions = suggestedTemplates(preferences.templates, date);
  const occupied = (value) => {
    const state = storeFor(value).snapshot();
    return Boolean(state.draft || state.saving || state.confirmed?.record);
  };
  const strip = Array.from({ length: 7 }, (_, index) => {
    const dayKey = fmtDate(weekStart.add(index, 'day'));
    const local = !archived && dayKey <= today && !(startedOn && dayKey < startedOn) && storeFor(dayKey).snapshot().draft;
    return { date: dayKey, status: local ? 'local' : dayKey === date ? status : week.data?.items.find((item) => item.work_date === dayKey)?.actual?.status };
  });

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const touch = (update) => {
    setRetryStatus(null);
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

  const shortcuts = [...new Set([
    ...preferences.favorites, ...preferences.recent,
    ...['lessons', 'grading', 'preparation', 'documentation'].map((code) => workTypes.find((w) => w.code === code)?.id),
  ])].map((id) => workTypes.find((w) => w.id === id && w.is_active)).filter(Boolean).slice(0, 4);

  const addRow = (type) => {
    const row = newRow({ workTypeId: type?.id });
    if (type?.code === 'lessons') Object.assign(row, lessonTime('', 45));
    if (type) remember([type.id]);
    setOpenKey(type ? null : row.key);
    touch((value) => ({ ...value, rows: [...value.rows, row] }));
  };

  const undoRemoval = () => {
    touch((value) => {
      const restored = [...value.rows];
      restored.splice(removed.index, 0, removed.row);
      return { ...value, rows: restored };
    });
    setRemoved(null);
  };

  const applyWorks = (entries, mode) => {
    if (mode === 'replace') setRemoved(null);
    const additions = entries.map(newRow);
    touch((value) => ({ ...value, rows: mode === 'replace' ? additions : [...value.rows, ...additions] }));
    remember(additions.map((row) => row.workTypeId));
  };

  const repeatWeek = (days) => {
    if (blocked || touring || days.some((item) => occupied(item.date))) return;
    for (const item of days) {
      const value = { ...toEditor(null, item.date), rows: item.rows.map(newRow) };
      storeFor(item.date).update({ draft: { base: null, editor: value, revision: 1 } });
    }
    setTool(null);
    week.refetch();
    if (days.some((item) => !storeFor(item.date).snapshot().stored)) {
      message.warning('Часть черновиков доступна только до перезагрузки. Сохраните каждый день отдельно.');
    } else {
      message.success('Черновики отмечены в календаре. Проверьте и сохраните каждый день отдельно.');
    }
    if (!days.some((item) => item.date === date)) pickDate(days[0].date);
  };

  const entries = rows.map(entryData);
  const missingWorkType = entries.some((entry) => !entry.work_type_id);
  const invalidDuration = rows.map(durationError).find(Boolean);
  const missingComment = rows.some((row) => workTypes.find((type) => type.id === row.workTypeId)?.requires_comment && !row.comment.trim());
  const inactiveType = entries.some((entry) => !workTypes.some((type) => type.is_active && type.id === entry.work_type_id));
  const templateIssue = !rows.length || inactiveType || invalidDuration || totals.all > 24
    ? 'Для сохранения шаблона заполните вид работы и время в каждой строке.' : null;

  const addTemplate = (name, weekdays) => {
    const template = {
      id: newKey(),
      name, weekdays,
      rows: entries.map((entry) => ({ workTypeId: entry.work_type_id, hours: entry.duration_hours, place: entry.location })),
    };
    savePreferences((value) => ({ ...value, templates: [...value.templates, template] }));
  };

  const submit = async (complete) => {
    if (store.snapshot().saving || day === undefined || conflict || readOnly || touring) return;
    setValidate(true);
    if (missingWorkType) { message.warning('Выберите вид работы в каждой строке'); return; }
    if (invalidDuration) { message.warning({ key: 'journal-time', content: invalidDuration }); return; }
    if (missingComment) { message.warning('Добавьте обязательные комментарии к работам'); return; }
    if (totals.all > 24) { message.warning({ key: 'journal-time', content: 'За день можно записать не больше 24 часов.' }); return; }
    if (complete && !rows.length && dayType === 'Учебный день') { message.warning('Добавьте хотя бы одну работу или поменяйте вид дня'); return; }

    const base = draft ? draft.base : recordToken(day);
    const revision = draft?.revision;
    const nextStatus = complete ? 'completed' : 'draft';
    const readLatest = async () => {
      const latest = await workloadApi.daily(schoolId, { dateFrom: date, dateTo: date, teacherId });
      return latest.items.find((item) => item.work_date === date) ?? null;
    };
    const showConflict = (latestDay) => {
      if (!mounted.current) return;
      if (!store.snapshot().draft) store.update({ draft: { base, editor, revision: 1 } });
      setConflict({ day: latestDay });
      requestAnimationFrame(() => document.querySelector('.journal-conflict')?.scrollIntoView({ block: 'center' }));
    };
    setRemoved(null);
    setRetryStatus(null);
    store.update({ saving: nextStatus });
    try {
      const latestDay = await readLatest();
      if (!mounted.current) return;
      if (recordToken(latestDay) !== base) {
        showConflict(latestDay);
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
      let result;
      try {
        result = await save.mutateAsync(latestDay
          ? { recordId: latestDay.actual.id, version: latestDay.actual.version, body }
          : { body: { ...body, teacher_id: teacherId, work_date: date } });
      } catch (error) {
        if (error.status !== 409) throw error;
        showConflict(await readLatest());
        return;
      }
      const current = store.snapshot().draft;
      store.update({
        confirmed: { previous: base, record: result },
        draft: !current || current.revision === revision ? null : { ...current, base: recordToken(result) },
      });
      if (mounted.current) {
        setValidate(false);
        setEditingComplete(false);
        message.success(complete ? status === 'completed' ? 'Правки сохранены' : 'День завершён' : 'Черновик сохранён');
      }
    } catch (error) {
      if (!mounted.current) return;
      if (!navigator.onLine || (error instanceof TypeError && /fetch|network|load failed/i.test(error.message))) setRetryStatus(nextStatus);
      else message.error(error.message);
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
    setRemoved(null);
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
      setRemoved(null);
      setRetryStatus(null);
      setValidate(false);
      setEditingComplete(false);
    },
  });

  const copyTo = (target) => {
    if (!mounted.current || occupied(target)) return;
    const destination = storeFor(target);
    destination.update({
      draft: {
        base: null, revision: 1,
        editor: { ...toEditor(null, target), rows: rows.map((row) => ({ ...row, key: newKey() })) },
      },
    });
    if (!destination.snapshot().stored) message.warning('Черновик доступен только до перезагрузки страницы.');
    else message.success('Работы скопированы в черновик. Проверьте их перед сохранением.');
    pickDate(target);
  };

  const dayStatus = saving ? <span>Сохраняем…</span>
    : draft ? <b className="journal-time">{stored ? 'В этой вкладке' : 'Не сохранено'}</b>
    : editingComplete ? <span>Редактирование</span>
    : status === 'draft' ? <span>Черновик сохранён</span>
    : status ? <StatusTag status={status} /> : <span className="journal-muted">Нет записи</span>;
  const dayFields = <DayFields dayType={dayType} readOnly={readOnly} totals={totals}
    onDayType={(value) => touch((current) => ({ ...current, dayType: value }))} />;

  const completed = !loading && !blocked && readOnly && !week.isError && !workTypesQ.isError;
  const calendar = (
    <Card size="small" className="journal-card journal-calendar">
      <div className="date-nav">
        <Button type="text" icon={<LeftOutlined />} aria-label="Предыдущая неделя" onClick={() => pickDate(fmtDate(dayjs(date).subtract(1, 'week')))} />
        <DatePicker maxDate={dayjs(today)} value={dayjs(date)} onChange={(value) => value && pickDate(fmtDate(value))} format="D MMMM YYYY"
          allowClear={false} variant="borderless" inputReadOnly suffixIcon={null} className="date-nav-picker" aria-label="Выбрать дату" />
        <Button type="text" icon={<RightOutlined />} aria-label="Следующая неделя"
          disabled={!dayjs(date).isBefore(dayjs(today), 'isoWeek')}
          onClick={() => pickDate(fmtDate(dayjs(date).add(1, 'week')) > today ? today : fmtDate(dayjs(date).add(1, 'week')))} />
      </div>
      {!weekReady && week.isFetching ? <Skeleton.Input active block style={{ height: 56 }} /> : <WeekStrip days={strip} selected={date} today={today} onPick={pickDate} />}
      {!loading && !completed && (
        <details className="journal-compact-summary">
          <summary>
            <span>{dayType} · <b className="journal-time">{displayDuration(totals.all)}</b></span>
            {dayStatus}
            <DownOutlined aria-hidden />
          </summary>
          <div className="journal-compact-fields">{dayFields}</div>
        </details>
      )}
    </Card>
  );
  const back = <Link className="journal-back" to="/overview"><ArrowLeftOutlined /> К обзору</Link>;
  const graph = weekReady && <WeekSummary days={strip} items={week.data.items} summary={week.data.summary} selected={date} />;
  if (loading && !week.isError && !workTypesQ.isError) {
    return (
      <div className="page page--work journal" aria-busy="true">
        <PageHead title="Моя нагрузка" extra={back} />
        <Card><TableSkeleton rows={6} /></Card>
      </div>
    );
  }
  if (completed) {
    return (
      <div className="page page--work journal journal-completed">
        <PageHead title="Моя нагрузка" extra={back} />
        {calendar}
        <DaySummary {...{ rows, dayType, dayComment, totals, workTypes, schoolId, teacherId, date, today, startedOn, occupied }}
          onCopy={copyTo} onEdit={(comment) => {
            setEditingComplete(true);
            if (comment) requestAnimationFrame(() => document.getElementById('day-comment')?.focus());
          }} />
        {graph}
      </div>
    );
  }

  return (
    <div className={`page page--work journal${!readOnly && !loading ? ' page--with-footer' : ''}`}>
      <PageHead title="Моя нагрузка" sub="Сколько времени фактически заняла каждая работа" extra={back} />
      <div className="work-grid">
        <div className="work-left">
          {calendar}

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
            {archived && <Alert className="journal-card" type="info" message="Архив школы доступен только для просмотра." />}
            {beforeTransfer && <Alert className="journal-card" type="info" message="Дата до начала текущего периода работы. Доступен только просмотр." />}
            {isFuture && <Alert className="journal-card" type="info" showIcon message="День можно заполнить, когда он наступит." />}
            {draft && restored && !conflict && <Alert className="journal-card" showIcon type="info" message="Восстановили правки из этой вкладки. Проверьте их перед сохранением." />}
            {conflict && (
              <Alert className="journal-card" type="warning" showIcon message="Журнал на сервере изменился" description={(
                <div className="journal-conflict">
                  <p>{conflict.day
                    ? `В журнале на сервере — ${conflict.day.day_type ?? 'вид дня не указан'}.`
                    : 'На сервере пока нет записи за этот день.'}</p>
                  {conflict.day && <DayReview {...toEditor(conflict.day, date)} workTypes={workTypes} total={conflict.day.actual.total_hours} />}
                  <div className="journal-dialog-actions">
                    <Button onClick={discardDraft}>Открыть серверную версию</Button>
                    <Button onClick={() => resolveConflict(true)}>Оставить мой черновик</Button>
                  </div>
                </div>
              )} />
            )}
            <div className="entries-head">
              <h2>Работы за день</h2>
              {!readOnly && <Button className="journal-quick-fill" icon={<ThunderboltOutlined />} onClick={() => setTool({ kind: 'menu' })}>
                Быстрое заполнение
              </Button>}
              {editingComplete && !draft && <Button type="link" onClick={() => setEditingComplete(false)}>Отмена</Button>}
              {draft && !readOnly && !conflict && day !== undefined && <Button type="link" disabled={Boolean(saving)} onClick={discardDraft}>Сбросить правки</Button>}
            </div>
            {readOnly ? <DayReview rows={rows} workTypes={workTypes} dayComment={dayComment} total={totals.all} /> : <>
              {!rows.length && (
                <div className="journal-empty">
                  {suggestions.length > 0 && <div className="journal-quick">
                    <span className="journal-muted">По расписанию</span>
                    {suggestions.map((template) => <Button key={template.id} icon={<StarFilled />}
                      onClick={() => setTool({ kind: 'templates', initialRows: template.rows })}>{template.name}</Button>)}
                  </div>}
                  <Button type="primary" icon={<PlusOutlined />} onClick={() => addRow()}>Добавить первую работу</Button>
                  <div className="journal-quick">
                    {shortcuts.map((type) => <Button key={type.id} onClick={() => addRow(type)}>{type.name}</Button>)}
                  </div>
                  <details>
                    <summary>Как заполнить день?</summary>
                    <p>Пять уроков по 45 минут в школе — 3 ч 45 мин. Если дома проверяли тетради ещё 30 минут, добавьте «Проверку работ» отдельной строкой. Итого за день получится 4 ч 15 мин.</p>
                    <p>В выходной без работы просто выберите вид дня «Выходной» и завершите день.</p>
                  </details>
                </div>
              )}
              <div className="entries">
                {rows.map((row, index) => (
                  <EntryCard validate={validate} openPicker={row.key === openKey} key={row.key} row={row} workTypes={workTypes} options={grouped}
                    favorite={preferences.favorites.includes(row.workTypeId)}
                    onChange={(patch) => changeRow(row.key, patch)}
                    onWorkType={(id) => {
                      setOpenKey(null);
                      const useLessons = workTypes.find((w) => w.id === id)?.code === 'lessons' && !readDuration(row);
                      changeRow(row.key, { workTypeId: id, ...(useLessons ? lessonTime('', 45) : { lessonCount: null, lessonMinutes: null }) });
                      remember([id]);
                    }}
                    onFavorite={() => toggleFavorite(row.workTypeId)}
                    onRemove={() => {
                      setOpenKey(null);
                      setRemoved({ index, row });
                      touch((value) => ({ ...value, rows: value.rows.filter((entry) => entry.key !== row.key) }));
                    }} />
                ))}
              </div>
              {rows.length > 0 && (
                <Button block icon={<PlusOutlined />} className="btn-dashed-primary journal-add"
                  onClick={() => addRow()}>
                  Добавить работу
                </Button>
              )}
              <div className="day-note">
                <label htmlFor="day-comment" className="day-note-head">
                  <MessageOutlined aria-hidden />
                  <span><b>Как прошёл день?</b><span>Что отняло больше всего сил, что помешало или помогло. Необязательно.</span></span>
                </label>
                <Input.TextArea id="day-comment" autoSize={{ minRows: 2, maxRows: 10 }} maxLength={3000} showCount
                  value={dayComment} placeholder="Например, три контрольные подряд"
                  onChange={(event) => touch((value) => ({ ...value, dayComment: event.target.value }))} />
              </div>
              <p className="journal-muted">За день можно записать до 24 ч. После завершения запись можно исправить через «Изменить день».</p>
              <div className="sticky-footer journal-footer">
                {retryStatus && !conflict && (
                  <div role="alert" className="journal-retry">
                    <span>Нет связи с сервером. Правки остались в этой вкладке. Проверьте подключение.</span>
                    <Button onClick={() => submit(retryStatus === 'completed')} disabled={Boolean(saving) || day === undefined}>Повторить</Button>
                  </div>
                )}
                {removed && <div className="journal-undo" role="status">Работа удалена <Button type="link" onClick={undoRemoval}>Вернуть</Button></div>}
                <div className="sticky-footer-inner">
                  <span className="journal-save-status" role="status">
                    Итого <b className="journal-time">{displayDuration(totals.all)}</b>
                    {saving ? ' · Сохраняем…' : draft && (stored ? ' · Правки до закрытия вкладки или выхода' : ' · Правки только до перезагрузки')}
                  </span>
                  <div className="sticky-footer-btns">
                    {status !== 'completed' && <Button loading={saving === 'draft'} disabled={Boolean(saving || conflict) || day === undefined} onClick={() => submit(false)}>Сохранить черновик</Button>}
                    <Button type="primary" loading={saving === 'completed'} disabled={Boolean(saving || conflict || (!rows.length && dayType === 'Учебный день')) || day === undefined} onClick={() => submit(true)}>
                      {status === 'completed' ? 'Сохранить правки' : 'Завершить день'}
                    </Button>
                  </div>
                </div>
              </div>
            </>}
          </div>
        )}

        <div className="work-extra">
          {graph}
          {!blocked && <DaySurvey {...{ schoolId, teacherId, date, today }} />}
        </div>
      </div>
      {tool?.kind === 'menu' && !readOnly && <QuickFill onPick={(kind) => setTool({ kind })} onClose={() => setTool(null)} />}
      {tool && tool.kind !== 'menu' && !readOnly && (
        <JournalTools key={tool.kind} {...tool} onClose={() => setTool(null)} date={date} today={today} schoolId={schoolId} teacherId={teacherId}
          startedOn={startedOn} occupied={occupied} onRepeat={repeatWeek}
          workTypes={workTypes} existingRows={rows.length} existingHours={totals.all} existingInvalid={Boolean(invalidDuration || missingWorkType)} onApply={applyWorks}
          templates={preferences.templates} templateIssue={templateIssue} onAdd={addTemplate}
          onSchedule={(id, weekdays) => savePreferences((value) => ({
            ...value, templates: value.templates.map((template) => template.id === id ? { ...template, weekdays } : template),
          }))}
          onRemove={(id) => savePreferences((value) => ({ ...value, templates: value.templates.filter((template) => template.id !== id) }))} />
      )}
    </div>
  );
}

export default function MyWorkload() {
  const { user, school, teacherId } = useSession();
  const [params, setParams] = useSearchParams();
  const calendar = useMemo(() => new Intl.DateTimeFormat('sv-SE', {
    timeZone: user?.time_zone ?? 'Europe/Moscow',
  }), [user?.time_zone]);
  const [today, setToday] = useState(() => calendar.format(new Date()));
  const [pendingDate, setPendingDate] = useState(null);
  const parameter = params.get('date');
  const candidate = dayjs(parameter);
  const selected = /^\d{4}-\d{2}-\d{2}$/.test(parameter ?? '') && candidate.isValid() && fmtDate(candidate) === parameter;
  const date = selected ? parameter : today;
  const key = journalKey('day', user?.id, school?.id, teacherId, date);

  useEffect(() => {
    let timer;
    const checkDate = () => {
      clearTimeout(timer);
      const current = calendar.format(new Date());
      if (current !== today) {
        const state = dayStore(key).snapshot();
        if (!selected && (state.draft || state.saving)) {
          const next = new URLSearchParams(params);
          next.set('date', date);
          setParams(next, { replace: true });
          setPendingDate(key);
        }
        setToday(current);
      }
      timer = setTimeout(checkDate, 60_050 - (Date.now() % 60_000));
    };
    checkDate();
    window.addEventListener('focus', checkDate);
    window.addEventListener('pageshow', checkDate);
    document.addEventListener('visibilitychange', checkDate);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', checkDate);
      window.removeEventListener('pageshow', checkDate);
      document.removeEventListener('visibilitychange', checkDate);
    };
  }, [calendar, today, date, selected, key, params, setParams]);

  const pickDate = (value) => {
    if (selected && date === value) return;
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

  return <>
    <WorkloadDay startedOn={school.started_on} archived={school.archived} key={key} userId={user.id} schoolId={school.id} teacherId={teacherId}
      date={date} today={today} pickDate={pickDate} />
    <Modal open={pendingDate === key} title={`Сегодня уже ${dayjs(today).format('D MMMM')}`}
      cancelText="Остаться" okText="Открыть сегодня"
      onCancel={() => setPendingDate(null)}
      onOk={() => {
        const next = new URLSearchParams(params);
        next.delete('date');
        setPendingDate(null);
        setParams(next);
      }}>
      Правки за {dayjs(date).format('D MMMM')} останутся на этой дате. Их можно открыть в календаре в этой вкладке.
    </Modal>
  </>;
}

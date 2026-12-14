import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import dayjs from 'dayjs';
import {
  Alert, App, Button, Card, DatePicker, Input, InputNumber, Segmented, Select, Skeleton,
} from 'antd';
import {
  LeftOutlined, RightOutlined, PlusOutlined, DeleteOutlined, EditOutlined, MinusOutlined, MessageOutlined, CheckCircleFilled,
} from '@ant-design/icons';
import { useSession } from '../session/SessionContext';
import {
  useDailyRange, useSaveDay, useSurveyResponses, useWorkTypes,
} from '../api/queries';
import { PageHead, StatusTag, fmtH } from '../components/common';
import { TableSkeleton } from '../components/Skeletons';
import { colors } from '../theme';

export const PLACES = [
  { value: 'school', label: 'Школа' },
  { value: 'home', label: 'Дом' },
  { value: 'other', label: 'Другое' },
];
const DAY_TYPES = ['Учебный день', 'Выходной', 'Каникулы', 'Отпуск', 'Больничный', 'Другое'];
const STEP = 0.25;
const fmtDate = (d) => d.format('YYYY-MM-DD');
const sum = (arr, f) => arr.reduce((s, x) => s + (f(x) ?? 0), 0);
let keySeq = 0;
const newKey = () => `row-${keySeq++}`;

const toRows = (log) => (log?.actual?.entries ?? []).map((e) => ({
  key: newKey(), workTypeId: e.work_type_id, hours: e.duration_hours, place: e.location, comment: e.comment ?? '', showComment: Boolean(e.comment),
}));

function WeekStrip({ days, selected, today, onPick }) {
  return (
    <>
      <div className="week-strip" role="group" aria-label="Дни недели">
        {days.map(({ date, status }) => {
          const d = dayjs(date);
          const active = date === selected;
          return (
            <button
              key={date}
              type="button"
              aria-pressed={active}
              className={`week-day${active ? ' week-day--active' : ''}${date > today ? ' week-day--off' : ''}`}
              onClick={() => onPick(date)}
              title={`${d.format('D MMMM')} — ${status === 'completed' ? 'завершён' : status === 'draft' ? 'черновик' : 'нет записи'}`}
            >
              <span className="dow">{d.format('dd')}</span>
              <span className="dnum" style={{ color: date === today ? colors.primary : undefined }}>{d.date()}</span>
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

function HoursStepper({ value, disabled, label, onChange }) {
  const set = (v) => onChange(Math.max(STEP, Math.min(24, Math.round(v / STEP) * STEP)));
  return (
    <div className="stepper">
      <Button type="text" icon={<MinusOutlined />} aria-label={`Меньше: ${label}`} disabled={disabled || value <= STEP} onClick={() => set(value - STEP)} />
      <InputNumber
        aria-label={`Часы: ${label}`}
        value={value}
        min={STEP}
        max={24}
        step={STEP}
        controls={false}
        decimalSeparator=","
        inputMode="decimal"
        variant="borderless"
        disabled={disabled}
        onChange={(v) => v != null && onChange(v)}
        formatter={(v) => `${String(v).replace('.', ',')} ч`}
        parser={(v) => Number(String(v).replace(/[^\d.,]/g, '').replace(',', '.'))}
      />
      <Button type="text" icon={<PlusOutlined />} aria-label={`Больше: ${label}`} disabled={disabled || value >= 24} onClick={() => set(value + STEP)} />
    </div>
  );
}

function EntryCard({ row, workTypes, readOnly, onChange, onRemove }) {
  const wt = workTypes.find((w) => w.id === row.workTypeId);
  const needComment = wt?.requires_comment;
  const options = workTypes
    .filter((w) => w.is_active || w.id === row.workTypeId)
    .map((w) => ({ value: w.id, label: w.is_active ? w.name : `${w.name} (архив)`, disabled: !w.is_active }));
  return (
    <div className="entry-card">
      <div className="entry-row">
        <Select
          aria-label="Вид работы"
          value={row.workTypeId}
          options={options}
          disabled={readOnly}
          showSearch
          optionFilterProp="label"
          placeholder="Вид работы"
          onChange={(v) => onChange({ workTypeId: v })}
          className="entry-type"
        />
        <HoursStepper value={row.hours} disabled={readOnly} label={wt?.name ?? ''} onChange={(hours) => onChange({ hours })} />
        <Segmented aria-label="Где" options={PLACES} value={row.place} disabled={readOnly} onChange={(place) => onChange({ place })} className="entry-place" block />
        {!readOnly && (
          <div className="entry-actions">
            {!needComment && (
              <Button
                type="text"
                icon={<MessageOutlined />}
                aria-label="Комментарий к работе"
                aria-pressed={row.showComment}
                className={row.showComment ? 'icon-on' : undefined}
                onClick={() => onChange({ showComment: !row.showComment })}
              />
            )}
            <Button type="text" icon={<DeleteOutlined />} aria-label="Удалить работу" onClick={onRemove} />
          </div>
        )}
      </div>
      {(row.showComment || needComment || (readOnly && row.comment)) && (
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
  const home = sum(items, (r) => r.actual.at_home_hours);
  return (
    <Card size="small" style={{ marginBottom: 12 }}>
      <div className="wk-head">
        <h2>Неделя</h2>
        <span className="muted">{days.length && `${dayjs(days[0].date).format('D MMM')} – ${dayjs(days[6].date).format('D MMM')}`}</span>
      </div>
      <div className="wk-bars" role="img" aria-label={`За неделю ${fmtH(summary.actual_hours)} ч`}>
        {days.map(({ date }) => {
          const a = byDate[date];
          const total = a?.total_hours ?? 0;
          const atHome = a?.at_home_hours ?? 0;
          return (
            <div key={date} className={`wk-col${date === selected ? ' wk-col--on' : ''}`} title={`${dayjs(date).format('D MMMM')}: ${a ? `${fmtH(total)} ч` : 'нет записи'}`}>
              <span className="wk-val">{a ? fmtH(total) : ''}</span>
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
        <div><span>Всего</span><b style={{ color: colors.factText }}>{fmtH(summary.actual_hours)} ч</b></div>
        <div><span>Дома</span><b>{fmtH(home)} ч</b></div>
        <div><span>В выходные</span><b>{fmtH(summary.weekend_hours)} ч</b></div>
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
            <div className="muted">{state === 'done' ? 'Спасибо! Следующая — завтра.' : 'Ежедневная анкета, около 2 минут.'}</div>
          </div>
          <Link to={state === 'done' ? `/history/${r.id}` : '/my/surveys'}>
            <Button type={state === 'done' ? 'default' : 'primary'}>{state === 'done' ? 'Ответы' : state === 'draft' ? 'Дописать' : 'Заполнить'}</Button>
          </Link>
        </div>
      )}
    </Card>
  );
}

export default function MyWorkload() {
  const { school, teacherId } = useSession();
  const { message, modal } = App.useApp();
  const today = fmtDate(dayjs());
  const [date, setDate] = useState(today);
  const [rows, setRows] = useState([]);
  const [dayType, setDayType] = useState('Учебный день');
  const [dayComment, setDayComment] = useState('');
  const [dirty, setDirty] = useState(false);
  const [editing, setEditing] = useState(false);

  const weekStart = dayjs(date).startOf('isoWeek');
  const range = { dateFrom: fmtDate(weekStart), dateTo: fmtDate(weekStart.add(6, 'day')) };
  const week = useDailyRange(school?.id, range, { enabled: Boolean(teacherId) });
  const workTypesQ = useWorkTypes({ includeArchived: true });
  const save = useSaveDay(school?.id);

  const workTypes = workTypesQ.data ?? [];
  const weekReady = week.data && !week.isPlaceholderData;
  const day = weekReady ? week.data.items.find((r) => r.work_date === date) ?? null : undefined;
  const status = day?.actual?.status ?? null;
  const isFuture = date > today;
  const beforeTransfer = school?.started_on && date < school.started_on;
  const readOnly = beforeTransfer || isFuture || !editing;

  useEffect(() => {
    if (day === undefined) return;
    setRows(toRows(day));
    setDayType(day?.day_type ?? (dayjs(date).isoWeekday() > 5 ? 'Выходной' : 'Учебный день'));
    setDayComment(day?.actual?.comment ?? '');
    setDirty(false);
    setEditing(status !== 'completed');
  }, [date, weekReady, day?.actual?.id, day?.actual?.status, day?.actual?.total_hours]);

  const strip = Array.from({ length: 7 }, (_, i) => {
    const d = fmtDate(weekStart.add(i, 'day'));
    return { date: d, status: week.data?.items.find((x) => x.work_date === d)?.actual?.status };
  });

  const totals = useMemo(() => ({
    all: sum(rows, (r) => r.hours),
    school: sum(rows.filter((r) => r.place === 'school'), (r) => r.hours),
    home: sum(rows.filter((r) => r.place === 'home'), (r) => r.hours),
  }), [rows]);

  const touch = (fn) => { fn(); setDirty(true); };
  const update = (key, patch) => touch(() => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r))));

  const pickDate = (d) => {
    if (d === date) return;
    if (!dirty) { setDate(d); return; }
    modal.confirm({
      title: 'Есть несохранённые изменения',
      content: 'Перейти к другому дню без сохранения?',
      okText: 'Перейти',
      cancelText: 'Остаться',
      onOk: () => setDate(d),
    });
  };

  const submit = async (complete) => {
    if (rows.some((r) => !r.workTypeId)) { message.warning('Выберите вид работы в каждой строке'); return; }
    const noComment = rows.find((r) => workTypes.find((w) => w.id === r.workTypeId)?.requires_comment && !r.comment.trim());
    if (noComment) { message.warning('Для вида «Другое» нужен комментарий: что делали'); return; }
    if (totals.all > 24) { message.warning('За день не может быть больше 24 часов'); return; }
    if (complete && !rows.length && dayType === 'Учебный день') { message.warning('Добавьте хотя бы одну работу или поменяйте вид дня'); return; }
    const body = {
      day_type: dayType,
      status: complete ? 'completed' : 'draft',
      comment: dayComment.trim() || null,
      entries: rows.map((r) => ({
        work_type_id: r.workTypeId, duration_hours: r.hours, location: r.place, comment: r.comment.trim() || null,
      })),
    };
    try {
      await save.mutateAsync(day?.actual
        ? { recordId: day.actual.id, body }
        : { body: { ...body, teacher_id: teacherId, work_date: date } });
      setDirty(false);
      message.success(complete ? 'День завершён' : 'Черновик сохранён');
    } catch (e) {
      message.error(e.message);
    }
  };

  if (!teacherId) {
    return (
      <div className="page page--work">
        <PageHead title="Моя нагрузка" />
        <Alert type="warning" showIcon message="Учётная запись не связана с профилем педагога в этой школе" description="Попросите администратора связать аккаунт с вашей карточкой педагога." />
      </div>
    );
  }

  const loading = day === undefined || workTypesQ.isPending;
  const firstActive = workTypes.find((w) => w.is_active);

  return (
    <div className="page page--work page--with-footer">
      <PageHead title="Моя нагрузка" sub="Сколько времени фактически заняла каждая работа" />

      <div className="work-grid">
      <div className="work-left">
      <Card size="small" style={{ marginBottom: 12 }}>
        <div className="date-nav">
          <Button type="text" icon={<LeftOutlined />} aria-label="Предыдущая неделя" onClick={() => pickDate(fmtDate(dayjs(date).subtract(1, 'week')))} />
          <DatePicker
            value={dayjs(date)}
            onChange={(d) => d && pickDate(fmtDate(d))}
            format={(v) => v.format('dd, D MMMM YYYY')}
            allowClear={false}
            variant="borderless"
            inputReadOnly
            suffixIcon={null}
            className="date-nav-picker"
            aria-label="Выбрать дату"
          />
          <Button type="text" icon={<RightOutlined />} aria-label="Следующая неделя" onClick={() => pickDate(fmtDate(dayjs(date).add(1, 'week')))} />
        </div>
        {week.isPending ? <Skeleton.Input active block style={{ height: 64 }} /> : <WeekStrip days={strip} selected={date} today={today} onPick={pickDate} />}
      </Card>

      {loading ? (
        <Card><TableSkeleton rows={6} /></Card>
      ) : (
          <Card size="small" style={{ marginBottom: 12 }}>
            <div className="day-head">
              <h2>{dayjs(date).format('dddd, D MMMM')}</h2>
              {status ? <StatusTag status={status} /> : <span className="muted" style={{ fontSize: 14 }}>нет записи</span>}
            </div>
            <label className="field" style={{ marginTop: 12 }}>
              Вид дня
              <Select value={dayType} disabled={readOnly} options={DAY_TYPES.map((v) => ({ value: v, label: v }))} onChange={(v) => touch(() => setDayType(v))} />
            </label>
            <div className="day-totals">
              <div><span>Всего</span><b style={{ color: colors.factText }}>{fmtH(totals.all)} ч</b></div>
              <div><span>В школе</span><b>{fmtH(totals.school)} ч</b></div>
              <div><span>Дома</span><b>{fmtH(totals.home)} ч</b></div>
            </div>
          </Card>
      )}
      </div>

      {!loading && (
        <div className="work-right">
          {beforeTransfer && <Alert type="info" message="Дата до начала текущего периода работы. Доступен только просмотр." />}
          {isFuture && <Alert type="info" showIcon message="Этот день ещё не наступил — заполнить его можно будет в сам день или позже." style={{ marginBottom: 12 }} />}

          <div className="entries-head">
            <h2>Что делали</h2>
            {!beforeTransfer && !isFuture && readOnly && <Button icon={<EditOutlined />} onClick={() => setEditing(true)}>Изменить</Button>}
          </div>

          {!rows.length && (
            <div className="muted" style={{ padding: '4px 0 12px' }}>
              {readOnly ? 'Работы не внесены.' : 'Пока пусто. Добавьте, чем занимались: уроки, проверку, подготовку…'}
            </div>
          )}
          <div className="entries">
            {rows.map((r) => (
              <EntryCard
                key={r.key}
                row={r}
                workTypes={workTypes}
                readOnly={readOnly}
                onChange={(patch) => update(r.key, patch)}
                onRemove={() => touch(() => setRows((rs) => rs.filter((x) => x.key !== r.key)))}
              />
            ))}
          </div>

          {!readOnly && (
            <Button
              block
              size="large"
              icon={<PlusOutlined />}
              className="btn-dashed-primary"
              style={{ marginTop: 12 }}
              onClick={() => touch(() => setRows((rs) => [...rs, {
                key: newKey(), workTypeId: rs.length ? undefined : firstActive?.id, hours: 1, place: 'school', comment: '', showComment: false,
              }]))}
            >
              Добавить работу
            </Button>
          )}

          <div className="day-note">
            <label htmlFor="day-comment" className="day-note-head">
              <MessageOutlined aria-hidden />
              <span>
                <b>Как прошёл день?</b>
                <span>Что отняло больше всего сил, что помешало или помогло. Необязательно.</span>
              </span>
            </label>
            <Input.TextArea
              id="day-comment"
              autoSize={{ minRows: 4, maxRows: 10 }}
              maxLength={3000}
              showCount={!readOnly}
              disabled={readOnly}
              value={dayComment}
              placeholder={readOnly ? 'Без комментария' : 'Например: три контрольные подряд, проверяла до вечера'}
              onChange={(e) => touch(() => setDayComment(e.target.value))}
            />
          </div>
          <div className="muted" style={{ fontSize: 13, marginTop: 8 }}>Часы — астрономические. За день не больше 24 ч.</div>

          {!readOnly && (
            <div className="sticky-footer">
              <div className="sticky-footer-inner">
                <span className="muted" style={{ fontSize: 14 }}>{dirty ? 'Есть несохранённые изменения' : `Итого ${fmtH(totals.all)} ч`}</span>
                <div className="sticky-footer-btns">
                  <Button size="large" loading={save.isPending && save.variables?.body?.status === 'draft'} disabled={save.isPending} onClick={() => submit(false)}>
                    Сохранить черновик
                  </Button>
                  <Button size="large" type="primary" loading={save.isPending && save.variables?.body?.status === 'completed'} disabled={save.isPending} onClick={() => submit(true)}>
                    Завершить день
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="work-extra">
        {weekReady && <WeekSummary days={strip} items={week.data.items} summary={week.data.summary} selected={date} />}
        <TodaySurvey schoolId={school?.id} today={today} />
      </div>
      </div>
    </div>
  );
}

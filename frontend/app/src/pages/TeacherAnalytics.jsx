import { useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import dayjs from 'dayjs';
import {
  Alert, App, Button, Card, DatePicker, Empty, Grid, Select, Space,
} from 'antd';
import { CalendarOutlined, LeftOutlined, LockOutlined, PrinterOutlined, RightOutlined } from '@ant-design/icons';
import { useSession } from '../session/SessionContext';
import {
  useCompletion, useWorkloadAndWellbeing, useWorkTypes,
} from '../api/queries';
import { formatTime } from './workload/journal';
import { Kpi, fmtH } from '../components/common';
import { PageHelp } from '../components/SiteTour';
import { KpiSkeleton, PageSkeleton, TableSkeleton } from '../components/Skeletons';
import { summarize } from './insights';
import { periodPresets, reportRange } from './reports/filters';
import useReportFilters from './reports/useReportFilters';
import LongerSurveys from './reports/LongerSurveys';
import PeriodComparison, { AnnualMap } from './PeriodComparison';
import { useTeacherDirectory } from './directoryData';
import './analytics.css';
import './reports/analytics.css';
import { colors } from '../theme';

const fmtDate = (d) => d.format('YYYY-MM-DD');
const MAX_DAYS = 92;
const SECTIONS = {
  summary: 'Общая сводка',
  workload: 'Нагрузка',
  wellbeing: 'Самочувствие',
  comparison: 'Сравнение периодов',
};
const SCHOOL = colors.fact;
const HOME = '#F0BE8C';
const sum = (arr, f) => arr.reduce((s, x) => s + (f(x) ?? 0), 0);
const DAILY_ROWS = [
  ['fatigue_score', 'Усталость'],
  ['stress_score', 'Стресс'],
  ['emotional_exhaustion_today', 'Истощение'],
  ['workload_perception', 'Ощущаемая нагрузка'],
  ['recovery_capacity', 'Способность восстановиться'],
  ['control_over_tasks', 'Контроль над задачами'],
];

function ReportSections({ current, onChange }) {
  const tabs = Object.keys(SECTIONS);
  const move = (event, index) => {
    const next = {
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (next == null) return;
    event.preventDefault();
    event.currentTarget.parentElement.children[next].focus();
    onChange(tabs[next]);
  };
  return (
    <div className="report-sections" data-tour="report-sections" role="tablist" aria-label="Разделы аналитики">
      {tabs.map((key, index) => (
        <button key={key} id={'tab-' + key} type="button" role="tab" aria-controls="report-panel"
          aria-selected={key === current} tabIndex={key === current ? 0 : -1}
          onKeyDown={(event) => move(event, index)} onClick={() => onChange(key)}>
          {SECTIONS[key]}
        </button>
      ))}
    </div>
  );
}

function DayChart({ days: periodDays, section }) {
  const { md, xl, xxl } = Grid.useBreakpoint();
  const size = xxl ? 28 : xl ? 21 : md ? 14 : 7;
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState(null);
  const lastPage = Math.ceil(periodDays.length / size) - 1;
  const end = periodDays.length - Math.min(page, lastPage) * size;
  const days = periodDays.slice(Math.max(0, end - size), end);
  const selected = days.find((d) => d.date === picked);
  const shift = (change) => {
    setPage(Math.min(page, lastPage) + change);
    setPicked(null);
  };
  const max = Math.ceil(Math.max(8, ...periodDays.map((d) => d.total ?? 0)) / 2) * 2;
  const cols = { gridTemplateColumns: `min(31%, 185px) repeat(${days.length}, minmax(0, 1fr))` };
  return (
    <div className="day-chart-scroll">
      <div className="chart-nav">
        {lastPage > 0 && <Button icon={<LeftOutlined />} aria-label="Раньше" disabled={page >= lastPage} onClick={() => shift(1)} />}
        <span>{dayjs(days[0].date).format('D MMM YYYY')} – {dayjs(days.at(-1).date).format('D MMM YYYY')}</span>
        {lastPage > 0 && <Button icon={<RightOutlined />} aria-label="Позже" disabled={!page} onClick={() => shift(-1)} />}
      </div>
      <div>
        {section !== 'wellbeing' && <div className="day-grid day-grid--bars" style={cols}>
          <div className="day-axis"><span>{Math.round(max)} ч</span><span>{Math.round(max / 2)} ч</span><span>0</span></div>
          {days.map((d) => (
            <button type="button"
              key={d.date}
              onClick={() => setPicked(d.date)}
              aria-pressed={selected?.date === d.date}
              className="day-stack"
              title={`${dayjs(d.date).format('D MMMM')}: ${d.total == null ? 'нет журнала' : `${formatTime(d.total)}, из них в школе ${formatTime(d.school)}`}`}
            >
              {d.total == null
                ? (d.weekend ? null : <div className="day-bar day-bar--missing" />)
                : (
                  <>
                    <div style={{ height: `${(d.rest / max) * 100}%`, background: HOME, borderRadius: d.school ? '3px 3px 0 0' : 3 }} />
                    <div style={{ height: `${(d.school / max) * 100}%`, background: SCHOOL, borderRadius: d.rest ? '0 0 3px 3px' : 3 }} />
                  </>
                )}
            </button>
          ))}
        </div>}
        <div className="day-grid" style={cols}>
          <span className="day-label">День<small>Месяц</small></span>
          {days.map((d) => (
            <span key={d.date} className="day-label" style={d.weekend ? { color: 'var(--fact-text)', fontWeight: 600 } : undefined}>
              <time dateTime={d.date} title={dayjs(d.date).format('D MMMM YYYY')}>
                {dayjs(d.date).format('DD')}<small>{dayjs(d.date).format('MM')}</small>
              </time>
            </span>
          ))}
        </div>
        {section !== 'workload' && DAILY_ROWS.map(([code, label], i) => (
          <div key={code} className="day-grid day-grid--scores" style={{ ...cols, marginTop: i ? 4 : 12 }}>
            <span className="day-row-label">{label}</span>
            {days.map((d) => (
              d.scores?.[code] != null
                ? <span key={d.date} className="day-score" style={{ background: colors.scale[d.scores[code] - 1], color: d.scores[code] >= 4 ? '#fff' : '#145A50' }} title={`${label}: ${d.scores[code]}`}>{d.scores[code]}</span>
                : <span key={d.date} className="day-score day-score--empty" aria-label="нет ответа">·</span>
            ))}
          </div>
        ))}
      </div>
      {section !== 'wellbeing' && selected && <p className="chart-selected" aria-live="polite">
        <b>{dayjs(selected.date).format('D MMMM')}</b> · {selected.total == null ? 'Нет записи' :
          'В школе ' + formatTime(selected.school) + ', дома и другое ' + formatTime(selected.rest)}
      </p>}
    </div>
  );
}

function Findings({ view, section }) {
  const { total, home, types, daily } = view;
  return (
    <div className="report-findings">
      {section !== 'wellbeing' && (
        <p>{view.observed ? <>
          За период записано <b>{formatTime(total)}</b> работы.
          {total > 0 && <> Дома — <b>{formatTime(home)}</b> ({Math.round(home / total * 100)}%).</>}
          {types[0]?.total > 0 && <> Больше всего времени заняла работа «{types[0].name}» — <b>{formatTime(types[0].total)}</b>.</>}
        </> : 'За период нет журналов нагрузки.'}</p>
      )}
      {section !== 'workload' && (
        <p>{daily.responses ? <>
          Отправлено ежедневных анкет — <b>{daily.responses}</b>.
          {daily.fatigue != null && <> Средняя усталость — <b>{fmtH(daily.fatigue)} из 5</b>.</>}
          {daily.stress != null && <> Средний стресс — <b>{fmtH(daily.stress)} из 5</b>.</>}
        </> : 'За период нет отправленных ежедневных анкет.'}</p>
      )}
    </div>
  );
}

export default function TeacherAnalytics() {
  const compact = !Grid.useBreakpoint().sm;
  const { teacherId: paramId } = useParams();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const { school, role, teacherId: ownId, user } = useSession();
  const isTeacher = role === 'teacher';
  const { get, set, search } = useReportFilters('analytics');
  const section = Object.hasOwn(SECTIONS, get('tab')) ? get('tab') : 'summary';
  const from = get('from');
  const to = get('to');
  const range = useMemo(() => reportRange(from, to, [dayjs().startOf('isoWeek').subtract(3, 'week'), dayjs()], MAX_DAYS), [from, to]);
  const setRange = ([start, end]) => set({ from: fmtDate(start), to: fmtDate(end) });

  const [annual, setAnnual] = useState(false);
  const teachersQ = useTeacherDirectory(isTeacher ? null : school?.id);
  const teachers = teachersQ.data ?? [];
  const teacher = teachers.find((t) => String(t.id) === paramId);
  const teacherId = isTeacher ? ownId : teacher?.id;
  const params = { dateFrom: fmtDate(range[0]), dateTo: fmtDate(range[1]) };
  const ww = useWorkloadAndWellbeing(school?.id, teacherId, params);
  const completion = useCompletion(school?.id, { ...params, teacherId }, { enabled: Boolean(teacherId) });
  const workTypesQ = useWorkTypes({ includeArchived: true });

  const failed = [ww, completion, workTypesQ].filter((q) => q.isError || q.isPaused);

  const view = useMemo(() => {
    if (!ww.data || !workTypesQ.data || !completion.data || ww.isPlaceholderData || completion.isPlaceholderData) return null;
    const logs = Object.fromEntries(ww.data.map(({ date, workload }) => [date, workload]));
    const withLog = Object.values(logs).filter(Boolean);
    const surveys = ww.data.flatMap((d) => d.surveys);
    const dailyScores = Object.fromEntries(surveys.filter((s) => s.cadence === 'daily').map((s) => [s.assessment_date, s.answers]));
    const days = [];
    for (let d = range[0]; !d.isAfter(range[1], 'day'); d = d.add(1, 'day')) {
      const date = fmtDate(d);
      const a = logs[date];
      days.push({
        date,
        weekend: d.isoWeekday() > 5,
        total: a ? a.actual_total_hours : null,
        school: a?.at_school_hours ?? 0,
        rest: a ? a.at_home_hours + a.other_hours : 0,
        scores: dailyScores[date],
      });
    }
    const total = sum(withLog, (r) => r.actual_total_hours);
    const home = sum(withLog, (r) => r.at_home_hours);
    const atSchool = sum(withLog, (r) => r.at_school_hours);
    const schoolDays = withLog.filter((r) => r.day_type === 'Учебный день' && r.actual_total_hours > 0);
    const weekendDays = days.filter((d) => d.weekend);
    const workedWeekends = weekendDays.filter((d) => (d.total ?? 0) > 0).length;

    const wt = Object.fromEntries(workTypesQ.data.map((w) => [w.id, w]));
    const byType = {};
    for (const r of withLog) {
      for (const e of r.entries) {
        const t = (byType[e.work_type_id] ??= { name: wt[e.work_type_id]?.name ?? 'Вид работы', total: 0, home: 0 });
        t.total += e.duration_hours;
        if (e.location === 'home') t.home += e.duration_hours;
      }
    }
    const types = Object.values(byType).sort((a, b) => b.total - a.total);

    const exp = completion.data.items[0]?.expected ?? { daily: 0, weekly: 0, monthly: 0 };
    const got = completion.data.items[0]?.by_cadence ?? { daily: 0, weekly: 0, monthly: 0 };
    const expTotal = exp.daily + exp.weekly + exp.monthly;
    const gotTotal = Math.min(got.daily, exp.daily) + Math.min(got.weekly, exp.weekly) + Math.min(got.monthly, exp.monthly);

    return {
      days,
      daily: summarize(ww.data),
      total,
      home,
      atSchool,
      other: sum(withLog, (r) => r.other_hours),
      avgSchoolDay: schoolDays.length ? sum(schoolDays, (r) => r.actual_total_hours) / schoolDays.length : null,
      weekendHours: weekendDays.some((d) => d.total != null) ? sum(weekendDays, (d) => d.total) : null,
      workedWeekends,
      weekendDays: weekendDays.length,
      observed: withLog.length,
      completed: withLog.filter((r) => r.status === 'completed').length,
      weekdays: exp.daily,
      coverage: expTotal ? Math.round((gotTotal / expTotal) * 100) : null,
      exp,
      got,
      types,
      typeMax: Math.max(1, ...types.map((t) => t.total)),
      longer: surveys.filter((s) => s.cadence !== 'daily'),
    };
  }, [ww.data, workTypesQ.data, completion.data, range, ww.isPlaceholderData, completion.isPlaceholderData]);

  if (!school) return <div className="page"><Empty description="Для просмотра аналитики выберите школу" /></div>;
  if (!isTeacher) {
    if (teachersQ.isError || teachersQ.isPaused) {
      return (
        <div className="page">
          <Alert type="error" showIcon message="Не удалось загрузить список педагогов"
            action={<Button onClick={() => teachersQ.refetch()}>Повторить</Button>} />
        </div>
      );
    }
    if (teachersQ.isPending || teachersQ.isPlaceholderData) return <PageSkeleton />;
    if (!teachers.length) {
      return (
        <div className="page">
          <div className="page-head"><h1>Аналитика</h1></div>
          <Card>
            <Empty description={`В школе «${school.name}» пока нет педагогов. Выберите другую школу для просмотра аналитики.`}>
              <Link to="/schools">Школы и педагоги</Link>
            </Empty>
          </Card>
        </div>
      );
    }
    if (!paramId) return <Navigate to={{ pathname: `/analytics/teachers/${teachers[0].id}`, search }} replace />;
  }

  const name = isTeacher ? user.name : teacher?.full_name ?? teacher?.external_id ?? 'Аналитика';
  const placeTotal = view ? view.atSchool + view.home + view.other : 0;
  const pct = (v) => (placeTotal ? `${(v / placeTotal) * 100}%` : '0%');

  return (
    <div className="page analytics-page">
      <div className="page-head">
        <div>
          <div className="muted" style={{ fontSize: 14, marginBottom: 4 }}>
            {isTeacher ? 'Моя аналитика' : <><Link to="/analytics/teachers">Аналитика</Link> / {school?.name}</>}
          </div>
          <div className="heading-with-help"><h1>
            {!isTeacher && teacher ? (
              <Link className="teacher-profile-link" to={`/schools?teacher=${encodeURIComponent(teacher.id)}`}
                title="Открыть в разделе «Школы и педагоги»">{name}</Link>
            ) : name}
          </h1><PageHelp /></div>
          <div className="sub">{teacher?.subject ?? ' '}</div>
        </div>
        <div className="filter-bar">
          {!isTeacher && (
            <Select
              showSearch
              optionFilterProp="label"
              aria-label="Педагог"
              placeholder="Выберите педагога"
              value={teacherId}
              loading={teachersQ.isPending}
              className="report-teacher"
              options={teachers.map((t) => ({ value: t.id, label: t.full_name ?? t.external_id }))}
              onChange={(v) => navigate({ pathname: `/analytics/teachers/${v}`, search })}
            />
          )}
          <DatePicker.RangePicker
            aria-label="Период"
            value={range}
            format={compact ? 'DD.MM.YYYY' : 'D MMM YYYY'}
            allowClear={false}
            className="range-compact"
            disabledDate={(d) => d.isAfter(dayjs(), 'day')}
            onChange={(r) => {
              if (!r) return;
              if (r[1].diff(r[0], 'day') >= MAX_DAYS) { message.warning(`Период не больше ${MAX_DAYS} дней`); return; }
              setRange(r);
            }}
          />
        </div>
      </div>

      <Space wrap className="analytics-tools">
        {periodPresets(dayjs(), 28).map(([label, start, end]) => {
          const active = range[0].isSame(start, 'day') && range[1].isSame(end, 'day');
          return <Button key={label} type={active ? 'primary' : 'default'} aria-pressed={active}
            onClick={() => setRange([start, end])}>{label}</Button>;
        })}
        <Button onClick={() => set({ from: null, to: null })}>Сбросить всё</Button>
        <Button icon={<CalendarOutlined />} aria-pressed={annual} onClick={() => setAnnual(!annual)}>{annual ? 'Скрыть год' : 'Карта года'}</Button>
        <Button disabled={!teacherId || !view || !ww.data?.length || ww.isPlaceholderData || completion.isPlaceholderData || failed.length > 0} icon={<PrinterOutlined />} onClick={() => window.print()}>Печать / PDF</Button>
      </Space>
      <div className="print-title">{school?.name} · {range[0].format('D MMM YYYY')} – {range[1].format('D MMM YYYY')}</div>
      {annual && teacherId && <AnnualMap schoolId={school.id} teacherId={teacherId} onPick={(date) => {
        setRange([date, date]);
        setAnnual(false);
      }} />}
      <ReportSections current={section} onChange={(tab) => set({ tab: tab === 'summary' ? null : tab })} />
      <div role="tabpanel" id="report-panel" aria-labelledby={'tab-' + section}>
        {!teacherId ? (
          <Card><Empty description={isTeacher
            ? 'Учётная запись не связана с профилем педагога'
            : 'Выбранного педагога нет в этой школе. Выберите другого педагога из списка.'} /></Card>
        ) : failed.length ? (
          <Alert type="error" showIcon message="Не удалось загрузить аналитику"
            action={<Button onClick={() => failed.forEach((q) => q.refetch())}>Повторить</Button>} />
        ) : ww.isPlaceholderData || completion.isPlaceholderData ? (
          <PageSkeleton />
        ) : ww.data?.length === 0 && section !== 'comparison' ? (
          <Card><Empty description="За выбранный период нет записей о нагрузке и подтверждённых анкет. Выберите другой период." /></Card>
        ) : !view ? (
          <>
            <KpiSkeleton count={5} />
            <Card><TableSkeleton rows={8} /></Card>
          </>
        ) : (
          <div className="report-sections-content" data-section={section}>
            {section !== 'comparison' && <Findings view={view} section={section} />}
            <div className="kpi-grid">
              <Kpi label="Всего за период" value={formatTime(view.observed ? view.total : null)} tone="fact" hint={view.avgSchoolDay == null ? 'учебных дней нет' : `в среднем ${formatTime(view.avgSchoolDay)} за учебный день`} />
              <Kpi label="Дома" value={formatTime(view.observed ? view.home : null)} unit={view.total ? `· ${Math.round(view.home / view.total * 100)}%` : ''} hint={!view.observed ? 'нет записей' : `в школе ${formatTime(view.atSchool)}, другое ${formatTime(view.other)}`} />
              <Kpi label="В выходные" value={formatTime(view.weekendHours)} tone={view.weekendHours > 0 ? 'fact' : undefined} highlight={view.weekendHours > 0} hint={view.weekendHours == null ? 'нет записей' : `в ${view.workedWeekends} из ${view.weekendDays} выходных`} />
              <Kpi label="Журналы" value={view.observed} unit="дн." hint={`завершено ${view.completed} · будних дней в периоде ${view.weekdays}`} />
              <Kpi
                label="Охват анкетами"
                value={view.coverage == null ? '—' : view.coverage}
                unit={view.coverage == null ? '' : '%'}
                hint={Object.entries({ daily: 'День', weekly: 'Неделя', monthly: 'Месяц' })
                  .filter(([key]) => view.exp[key] > 0)
                  .map(([key, label]) => `${label} ${view.got[key]} из ${view.exp[key]}`).join(' · ') || 'За период анкет не требовалось'}
              />
            </div>

            <Card
              className="day-report" title={<>
                <span className="day-report-title">{section === 'workload' ? 'Нагрузка' : section === 'wellbeing' ? 'Самочувствие' : 'Нагрузка и самочувствие'} по дням</span>
                <span className="print-title">Нагрузка и самочувствие по дням</span>
              </>}
              extra={section !== 'wellbeing' && (
                <div className="legend">
                  <span><span className="legend-dot" style={{ background: SCHOOL }} />в школе, ч</span>
                  <span><span className="legend-dot" style={{ background: HOME }} />дома и другое, ч</span>
                  <span><span className="legend-dot legend-dot--missing" />нет журнала</span>
                </div>
              )}
              style={{ marginBottom: 16 }}
            >
              <DayChart key={[teacherId, params.dateFrom, params.dateTo].join('/')} days={view.days} section={section} />
              <table className="print-days">
                <thead><tr><th>Дата</th><th>Всего</th><th>В школе</th>{DAILY_ROWS.map(([code, label]) => <th key={code}>{label}</th>)}</tr></thead>
                <tbody>{view.days.map((day) => (
                  <tr key={day.date}>
                    <th>{dayjs(day.date).format('DD.MM')}</th><td>{formatTime(day.total)}</td><td>{formatTime(day.total == null ? null : day.school)}</td>
                    {DAILY_ROWS.map(([code]) => <td key={code}>{day.scores?.[code] ?? '—'}</td>)}
                  </tr>
                ))}</tbody>
              </table>
              <div className="muted day-report-note" style={{ fontSize: 13, marginTop: 12 }}>
                {section !== 'workload' && 'Чем темнее ячейка, тем выше оценка по шкале от 1 до 5. Для восстановления и контроля высокая оценка благоприятна. Точка означает пропуск. '}
                {section !== 'wellbeing' && 'Выберите столбец, чтобы увидеть часы за день.'}
              </div>
            </Card>

            <Card className="report-workload" title="Структура времени" extra={<span className="muted" style={{ fontSize: 13 }}>по видам работ</span>} style={{ height: '100%' }}>
              {view.types.length ? (
                <div className="type-bars">
                  {view.types.map((t) => (
                    <div key={t.name}>
                      <div className="type-bar-head">
                        <span>{t.name}</span>
                        <span className="num"><b>{formatTime(t.total)}</b>{t.home > 0 && <span className="muted"> · дома {formatTime(t.home)}</span>}</span>
                      </div>
                      <div className="type-bar-split">
                        <div style={{ width: `${((t.total - t.home) / view.typeMax) * 100}%`, background: SCHOOL }} />
                        <div style={{ width: `${(t.home / view.typeMax) * 100}%`, background: HOME }} />
                      </div>
                    </div>
                  ))}
                </div>
              ) : <div className="muted">{view.observed ? 'В журналах нет записей о видах работ.' : 'За период журналов нет.'}</div>}
              {!!view.observed && <>
                <div className="place-bar" style={{ marginTop: 16 }} role="img" aria-label={`В школе ${formatTime(view.atSchool)}, дома ${formatTime(view.home)}, другое ${formatTime(view.other)}`}>
                  <div style={{ width: pct(view.atSchool), background: SCHOOL }} />
                  <div style={{ width: pct(view.home), background: HOME }} />
                  <div style={{ width: pct(view.other), background: '#A6D3CB' }} />
                </div>
                <div className="legend" style={{ marginTop: 8 }}>
                  <span><span className="legend-dot" style={{ background: SCHOOL }} />школа {formatTime(view.atSchool)}</span>
                  <span><span className="legend-dot" style={{ background: HOME }} />дом {formatTime(view.home)}</span>
                  <span><span className="legend-dot" style={{ background: '#A6D3CB' }} />другое {formatTime(view.other)}</span>
                </div>
              </>}
            </Card>
            <Card className="report-wellbeing" title="Еженедельные и ежемесячные анкеты">
              <LongerSurveys schoolId={school?.id} entries={view.longer} />
              <div className="comments-note">
                <LockOutlined aria-hidden />
                <div>
                  {isTeacher
                    ? <>Ваши тексты и тон комментариев видите только вы — они в разделе <Link to="/history">«История»</Link>.</>
                    : 'Руководитель видит числовые оценки, тексты и тон комментариев скрыты.'}
                </div>
              </div>
            </Card>
            <PeriodComparison schoolId={school.id} teacherId={teacherId} range={range} rows={ww.data} />
          </div>
        )}
      </div>
    </div>
  );
}

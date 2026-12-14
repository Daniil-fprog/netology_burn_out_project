import { useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import dayjs from 'dayjs';
import {
  Alert, App, Button, Card, Col, DatePicker, Empty, Grid, Row, Select, Space,
} from 'antd';
import { CalendarOutlined, LeftOutlined, LockOutlined, PrinterOutlined, RightOutlined } from '@ant-design/icons';
import { useSession } from '../session/SessionContext';
import {
  useCompletion, useSurvey, useWorkloadAndWellbeing, useWorkTypes,
} from '../api/queries';
import { Kpi, fmtH } from '../components/common';
import { KpiSkeleton, PageSkeleton, TableSkeleton } from '../components/Skeletons';
import { ScoreSquare } from '../components/SurveyQuestions';
import PeriodComparison, { AnnualMap } from './PeriodComparison';
import { useTeacherDirectory } from './directoryData';
import './analytics.css';
import { colors } from '../theme';

const fmtDate = (d) => d.format('YYYY-MM-DD');
const MAX_DAYS = 92;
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

function DayChart({ days: periodDays }) {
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
  const max = Math.max(8, ...days.map((d) => d.total ?? 0));
  const cols = { gridTemplateColumns: `min(31%, 185px) repeat(${days.length}, minmax(0, 1fr))` };
  return (
    <div className="day-chart-scroll">
      {lastPage > 0 && <div className="chart-nav">
        <Button icon={<LeftOutlined />} aria-label="Раньше" disabled={page >= lastPage} onClick={() => shift(1)} />
        <span>{dayjs(days[0].date).format('D MMM')} – {dayjs(days.at(-1).date).format('D MMM')}</span>
        <Button icon={<RightOutlined />} aria-label="Позже" disabled={!page} onClick={() => shift(-1)} />
      </div>}
      <div>
        <div className="day-grid day-grid--bars" style={cols}>
          <div className="day-axis"><span>{Math.round(max)} ч</span><span>{Math.round(max / 2)} ч</span><span>0</span></div>
          {days.map((d) => (
            <button type="button"
              key={d.date}
              onClick={() => setPicked(d.date)}
              aria-pressed={selected?.date === d.date}
              className="day-stack"
              title={`${dayjs(d.date).format('D MMMM')}: ${d.total == null ? 'нет журнала' : `${fmtH(d.total)} ч, из них в школе ${fmtH(d.school)} ч`}`}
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
        </div>
        <div className="day-grid" style={cols}>
          <span />
          {days.map((d) => (
            <span key={d.date} className="day-label" style={d.weekend ? { color: 'var(--fact-text)', fontWeight: 600 } : undefined}>
              {dayjs(d.date).format(d.date.endsWith('-01') ? 'D.MM' : 'D')}
            </span>
          ))}
        </div>
        {DAILY_ROWS.map(([code, label], i) => (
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
      {selected && <p className="chart-selected" aria-live="polite">
        <b>{dayjs(selected.date).format('D MMMM')}</b> · {selected.total == null ? 'Нет записи' :
          'В школе ' + fmtH(selected.school) + ' ч, дома и другое ' + fmtH(selected.rest) + ' ч'}
      </p>}
    </div>
  );
}

function LongerSurveys({ schoolId, entries }) {
  const weekly = useSurvey(schoolId, 'weekly_reflection');
  const monthly = useSurvey(schoolId, 'monthly_wellbeing');
  const blocks = [
    ['Еженедельные', weekly.data, entries.filter((r) => r.cadence === 'weekly'), (r) => `неделя с ${dayjs(r.period_start).format('D MMM')}`],
    ['Ежемесячные', monthly.data, entries.filter((r) => r.cadence === 'monthly'), (r) => dayjs(r.period_start).format('MMMM')],
  ].filter(([, s, list]) => s && list.length);
  if (!blocks.length) return <div className="muted">За период нет отправленных еженедельных и ежемесячных анкет.</div>;
  return blocks.map(([title, survey, list, when]) => {
    const items = list.slice(-6);
    return (
      <div key={title} style={{ marginBottom: 12 }}>
        <div className="longer-head">
          <span style={{ fontWeight: 600 }}>{title}</span>
          <span className="muted" style={{ fontSize: 12 }}>{items.map(when).join(' · ')}</span>
        </div>
        {survey.questions.filter((q) => q.type === 'integer_scale').map((q) => (
          <div key={q.id} className="answer-row answer-row--compact">
            <span>{q.title}</span>
            <div style={{ display: 'flex', gap: 4 }}>
              {items.map((r) => <ScoreSquare key={r.id} value={r.answers[q.id]} title={when(r)} />)}
            </div>
          </div>
        ))}
      </div>
    );
  });
}

export default function TeacherAnalytics() {
  const { teacherId: paramId } = useParams();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const { school, role, teacherId: ownId, user } = useSession();
  const isTeacher = role === 'teacher';
  const [range, setRange] = useState(() => [dayjs().startOf('isoWeek').subtract(3, 'week'), dayjs()]);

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
    if (!ww.data || !workTypesQ.data || !completion.data) return null;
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
      longer: surveys.filter((s) => s.cadence !== 'daily').sort((a, b) => a.period_start.localeCompare(b.period_start)),
    };
  }, [ww.data, workTypesQ.data, completion.data, range]);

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
    if (!paramId) return <Navigate to={`/analytics/teachers/${teachers[0].id}`} replace />;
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
          <h1>
            {!isTeacher && teacher ? (
              <Link className="teacher-profile-link" to={`/schools?teacher=${encodeURIComponent(teacher.id)}`}
                title="Открыть в разделе «Школы и педагоги»">{name}</Link>
            ) : name}
          </h1>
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
              style={{ minWidth: 220 }}
              options={teachers.map((t) => ({ value: t.id, label: t.full_name ?? t.external_id }))}
              onChange={(v) => navigate(`/analytics/teachers/${v}`)}
            />
          )}
          <DatePicker.RangePicker
            aria-label="Период"
            value={range}
            format="D MMM YYYY"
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
        {[7, 28, 90].map((n) => <Button key={n}
          type={range[1].isSame(dayjs(), 'day') && range[1].diff(range[0], 'day') === n - 1 ? 'primary' : 'default'}
          onClick={() => setRange([dayjs().subtract(n - 1, 'day'), dayjs()])}>{n} дней</Button>)}
        <Button icon={<CalendarOutlined />} aria-pressed={annual} onClick={() => setAnnual(!annual)}>{annual ? 'Скрыть год' : 'Карта года'}</Button>
        <Button disabled={!teacherId || !view || !ww.data?.length || ww.isPlaceholderData || completion.isPlaceholderData || failed.length > 0} icon={<PrinterOutlined />} onClick={() => window.print()}>Печать / PDF</Button>
      </Space>
      <div className="print-title">{school?.name} · {range[0].format('D MMM YYYY')} – {range[1].format('D MMM YYYY')}</div>
      {annual && teacherId && <AnnualMap schoolId={school.id} teacherId={teacherId} onPick={(date) => {
        setRange([date, date]);
        setAnnual(false);
      }} />}
      {!teacherId ? (
        <Card><Empty description={isTeacher
          ? 'Учётная запись не связана с профилем педагога'
          : 'Выбранного педагога нет в этой школе. Выберите другого педагога из списка.'} /></Card>
      ) : failed.length ? (
        <Alert type="error" showIcon message="Не удалось загрузить аналитику"
          action={<Button onClick={() => failed.forEach((q) => q.refetch())}>Повторить</Button>} />
      ) : ww.isPlaceholderData || completion.isPlaceholderData ? (
        <PageSkeleton />
      ) : ww.data?.length === 0 ? (
        <Card><Empty description="За выбранный период нет записей о нагрузке и подтверждённых анкет. Выберите другой период." /></Card>
      ) : !view ? (
        <>
          <KpiSkeleton count={5} />
          <Card><TableSkeleton rows={8} /></Card>
        </>
      ) : (
        <div>
          <div className="kpi-grid">
            <Kpi label="Фактические часы" value={fmtH(view.observed ? view.total : null)} unit={view.observed ? 'ч' : ''} tone="fact" hint={view.avgSchoolDay == null ? 'учебных дней нет' : `в среднем ${fmtH(view.avgSchoolDay)} ч за учебный день`} />
            <Kpi label="Дома" value={fmtH(view.observed ? view.home : null)} unit={!view.observed ? '' : view.total ? `ч · ${Math.round((view.home / view.total) * 100)}%` : 'ч'} hint={!view.observed ? 'нет записей' : `в школе ${fmtH(view.atSchool)} ч, другое ${fmtH(view.other)} ч`} />
            <Kpi label="В выходные" value={fmtH(view.weekendHours)} unit={view.weekendHours == null ? '' : 'ч'} tone={view.weekendHours > 0 ? 'fact' : undefined} highlight={view.weekendHours > 0} hint={view.weekendHours == null ? 'нет записей' : `в ${view.workedWeekends} из ${view.weekendDays} выходных`} />
            <Kpi label="Журналы" value={view.observed} unit="дн." hint={`завершено ${view.completed} · будних дней в периоде ${view.weekdays}`} />
            <Kpi
              label="Охват анкетами"
              value={view.coverage == null ? '—' : view.coverage}
              unit="%"
              hint={`день ${view.got.daily}/${view.exp.daily} · нед. ${view.got.weekly}/${view.exp.weekly} · мес. ${view.got.monthly}/${view.exp.monthly}`}
            />
          </div>

          <Card
            className="day-report" title="Нагрузка и самочувствие по дням"
            extra={(
              <div className="legend">
                <span><span className="legend-dot" style={{ background: SCHOOL }} />в школе, ч</span>
                <span><span className="legend-dot" style={{ background: HOME }} />дома и другое, ч</span>
                <span><span className="legend-dot legend-dot--missing" />нет журнала</span>
              </div>
            )}
            style={{ marginBottom: 16 }}
          >
            <DayChart key={[teacherId, params.dateFrom, params.dateTo].join('/')} days={view.days} />
            <table className="print-days">
              <thead><tr><th>Дата</th><th>Всего, ч</th><th>В школе, ч</th>{DAILY_ROWS.map(([code, label]) => <th key={code}>{label}</th>)}</tr></thead>
              <tbody>{view.days.map((day) => (
                <tr key={day.date}>
                  <th>{dayjs(day.date).format('DD.MM')}</th><td>{fmtH(day.total)}</td><td>{fmtH(day.total == null ? null : day.school)}</td>
                  {DAILY_ROWS.map(([code]) => <td key={code}>{day.scores?.[code] ?? '—'}</td>)}
                </tr>
              ))}</tbody>
            </table>
            <div className="muted" style={{ fontSize: 13, marginTop: 12 }}>
              Чем темнее ячейка, тем выше оценка по шкале от 1 до 5. Для восстановления и контроля высокая оценка благоприятна. Точка означает пропуск. Выберите столбец, чтобы увидеть часы за день.
            </div>
          </Card>

          <PeriodComparison schoolId={school.id} teacherId={teacherId} range={range} rows={ww.data} />
          <Row gutter={[12, 12]}>
            <Col xs={24} lg={12}>
              <Card title="Структура времени" extra={<span className="muted" style={{ fontSize: 13 }}>по видам работ, ч</span>} style={{ height: '100%' }}>
                {view.types.length ? (
                  <div className="type-bars">
                    {view.types.map((t) => (
                      <div key={t.name}>
                        <div className="type-bar-head">
                          <span>{t.name}</span>
                          <span className="num"><b>{fmtH(t.total)}</b>{t.home > 0 && <span className="muted"> · дома {fmtH(t.home)}</span>}</span>
                        </div>
                        <div className="type-bar-split">
                          <div style={{ width: `${((t.total - t.home) / view.typeMax) * 100}%`, background: SCHOOL }} />
                          <div style={{ width: `${(t.home / view.typeMax) * 100}%`, background: HOME }} />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : <div className="muted">За период журналов нет.</div>}
                <div className="place-bar" style={{ marginTop: 16 }} role="img" aria-label={`В школе ${fmtH(view.atSchool)} ч, дома ${fmtH(view.home)} ч, другое ${fmtH(view.other)} ч`}>
                  <div style={{ width: pct(view.atSchool), background: SCHOOL }} />
                  <div style={{ width: pct(view.home), background: HOME }} />
                  <div style={{ width: pct(view.other), background: '#A6D3CB' }} />
                </div>
                <div className="legend" style={{ marginTop: 8 }}>
                  <span><span className="legend-dot" style={{ background: SCHOOL }} />школа {fmtH(view.atSchool)}</span>
                  <span><span className="legend-dot" style={{ background: HOME }} />дом {fmtH(view.home)}</span>
                  <span><span className="legend-dot" style={{ background: '#A6D3CB' }} />другое {fmtH(view.other)}</span>
                </div>
              </Card>
            </Col>
            <Col xs={24} lg={12}>
              <Card title="Еженедельные и ежемесячные анкеты" style={{ height: '100%' }}>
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
            </Col>
          </Row>
        </div>
      )}
    </div>
  );
}

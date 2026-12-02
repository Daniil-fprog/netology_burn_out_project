import { useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import dayjs from 'dayjs';
import {
  App, Card, Col, DatePicker, Empty, Row, Select,
} from 'antd';
import { LockOutlined } from '@ant-design/icons';
import { useSession } from '../session/SessionContext';
import {
  useAllTeachers, useCompletion, useDailyRange, useSurvey, useWorkloadAndWellbeing, useWorkTypes,
} from '../api/queries';
import { Kpi, fmtH } from '../components/common';
import { KpiSkeleton, TableSkeleton } from '../components/Skeletons';
import { ScoreSquare } from '../components/SurveyQuestions';
import { colors } from '../theme';

const fmtDate = (d) => d.format('YYYY-MM-DD');
const MAX_DAYS = 92;
const SCHOOL = colors.fact;
const HOME = '#F0BE8C';
const sum = (arr, f) => arr.reduce((s, x) => s + (f(x) ?? 0), 0);
const DAILY_ROWS = [['fatigue_score', 'Усталость'], ['stress_score', 'Стресс'], ['emotional_exhaustion_today', 'Истощение']];

function expectedSurveys(from, to) {
  let days = 0;
  const weeks = new Set();
  const months = new Set();
  for (let d = from; !d.isAfter(to, 'day'); d = d.add(1, 'day')) {
    if (d.isoWeekday() <= 5) days += 1;
    weeks.add(d.startOf('isoWeek').format('YYYY-MM-DD'));
    months.add(d.format('YYYY-MM'));
  }
  return { daily: days, weekly: weeks.size, monthly: months.size };
}

function DayChart({ days }) {
  const max = Math.max(8, ...days.map((d) => d.total ?? 0));
  const cols = { gridTemplateColumns: `96px repeat(${days.length}, minmax(26px, 1fr))` };
  return (
    <div className="day-chart-scroll">
      <div style={{ minWidth: 96 + days.length * 30 }}>
        <div className="day-grid day-grid--bars" style={cols}>
          <div className="day-axis"><span>{Math.round(max)} ч</span><span>{Math.round(max / 2)} ч</span><span>0</span></div>
          {days.map((d) => (
            <div
              key={d.date}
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
            </div>
          ))}
        </div>
        <div className="day-grid" style={cols}>
          <span />
          {days.map((d) => (
            <span key={d.date} className="day-label" style={d.weekend ? { color: colors.factText, fontWeight: 600 } : undefined}>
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

  const teachersQ = useAllTeachers(school?.id, { enabled: !isTeacher });
  const teacherId = isTeacher ? ownId : paramId;
  const params = { dateFrom: fmtDate(range[0]), dateTo: fmtDate(range[1]) };
  const daily = useDailyRange(school?.id, { ...params, teacherId, pageSize: 200 }, { enabled: Boolean(teacherId) });
  const ww = useWorkloadAndWellbeing(school?.id, teacherId, params);
  const completion = useCompletion(school?.id, { ...params, teacherId }, { enabled: Boolean(teacherId) });
  const workTypesQ = useWorkTypes({ includeArchived: true });

  const teacher = (teachersQ.data?.items ?? []).find((t) => t.id === teacherId);

  const view = useMemo(() => {
    if (!daily.data || !ww.data || !workTypesQ.data || !completion.data) return null;
    const logs = Object.fromEntries(daily.data.items.map((r) => [r.work_date, r]));
    const surveys = ww.data.flatMap((d) => d.surveys);
    const dailyScores = Object.fromEntries(surveys.filter((s) => s.cadence === 'daily').map((s) => [s.assessment_date, s.answers]));
    const days = [];
    for (let d = range[0]; !d.isAfter(range[1], 'day'); d = d.add(1, 'day')) {
      const date = fmtDate(d);
      const a = logs[date]?.actual;
      days.push({
        date,
        weekend: d.isoWeekday() > 5,
        total: a ? a.total_hours : null,
        school: a?.at_school_hours ?? 0,
        rest: a ? a.total_hours - a.at_school_hours : 0,
        scores: dailyScores[date],
      });
    }
    const withLog = daily.data.items;
    const total = sum(withLog, (r) => r.actual.total_hours);
    const home = sum(withLog, (r) => r.actual.at_home_hours);
    const atSchool = sum(withLog, (r) => r.actual.at_school_hours);
    const schoolDays = withLog.filter((r) => r.day_type === 'Учебный день' && r.actual.total_hours > 0);
    const weekendDays = days.filter((d) => d.weekend);
    const workedWeekends = weekendDays.filter((d) => (d.total ?? 0) > 0).length;

    const wt = Object.fromEntries(workTypesQ.data.map((w) => [w.id, w]));
    const byType = {};
    for (const r of withLog) {
      for (const e of r.actual.entries) {
        const t = (byType[e.work_type_id] ??= { name: wt[e.work_type_id]?.name ?? 'Вид работы', total: 0, home: 0 });
        t.total += e.duration_hours;
        if (e.location === 'home') t.home += e.duration_hours;
      }
    }
    const types = Object.values(byType).sort((a, b) => b.total - a.total);

    const exp = expectedSurveys(range[0], range[1]);
    const got = completion.data.items[0]?.by_cadence ?? { daily: 0, weekly: 0, monthly: 0 };
    const expTotal = exp.daily + exp.weekly + exp.monthly;
    const gotTotal = Math.min(got.daily, exp.daily) + Math.min(got.weekly, exp.weekly) + Math.min(got.monthly, exp.monthly);

    return {
      days,
      total,
      home,
      atSchool,
      other: Math.max(0, total - home - atSchool),
      avgSchoolDay: schoolDays.length ? sum(schoolDays, (r) => r.actual.total_hours) / schoolDays.length : null,
      weekendHours: daily.data.summary.weekend_hours,
      workedWeekends,
      weekendDays: weekendDays.length,
      observed: daily.data.summary.observed_days,
      completed: daily.data.summary.completed_days,
      weekdays: exp.daily,
      coverage: expTotal ? Math.round((gotTotal / expTotal) * 100) : null,
      exp,
      got,
      types,
      typeMax: Math.max(1, ...types.map((t) => t.total)),
      longer: surveys.filter((s) => s.cadence !== 'daily').sort((a, b) => a.period_start.localeCompare(b.period_start)),
    };
  }, [daily.data, ww.data, workTypesQ.data, completion.data, range]);

  if (!isTeacher && !paramId) {
    const first = teachersQ.data?.items?.[0];
    if (first) return <Navigate to={`/analytics/teachers/${first.id}`} replace />;
    if (teachersQ.data) return <div className="page"><Empty description="В школе пока нет педагогов" /></div>;
  }

  const name = isTeacher ? user.name : teacher?.full_name ?? teacher?.external_id ?? '…';
  const placeTotal = view ? view.atSchool + view.home + view.other : 0;
  const pct = (v) => (placeTotal ? `${(v / placeTotal) * 100}%` : '0%');

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="muted" style={{ fontSize: 14, marginBottom: 4 }}>
            {isTeacher ? 'Моя аналитика' : <><Link to="/analytics/teachers">Аналитика</Link> / {school?.name}</>}
          </div>
          <h1>{name}</h1>
          <div className="sub">{teacher?.subject ?? ' '}</div>
        </div>
        <div className="filter-bar">
          {!isTeacher && (
            <Select
              showSearch
              optionFilterProp="label"
              aria-label="Педагог"
              value={teacherId}
              loading={teachersQ.isPending}
              style={{ minWidth: 220 }}
              options={(teachersQ.data?.items ?? []).map((t) => ({ value: t.id, label: t.full_name ?? t.external_id }))}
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
              if (r[1].diff(r[0], 'day') > MAX_DAYS) { message.warning(`Период не больше ${MAX_DAYS} дней`); return; }
              setRange(r);
            }}
          />
        </div>
      </div>

      {!teacherId && isTeacher ? (
        <Empty description="Учётная запись не связана с профилем педагога" />
      ) : !view ? (
        <>
          <KpiSkeleton count={5} />
          <Card><TableSkeleton rows={8} /></Card>
        </>
      ) : (
        <div style={{ opacity: daily.isPlaceholderData || ww.isPlaceholderData ? 0.6 : 1, transition: 'opacity .2s' }}>
          <div className="kpi-grid">
            <Kpi label="Фактические часы" value={fmtH(view.total)} unit="ч" tone="fact" hint={view.avgSchoolDay == null ? 'учебных дней нет' : `в среднем ${fmtH(view.avgSchoolDay)} ч за учебный день`} />
            <Kpi label="Дома" value={fmtH(view.home)} unit={view.total ? `ч · ${Math.round((view.home / view.total) * 100)}%` : 'ч'} hint={`в школе ${fmtH(view.atSchool)} ч, другое ${fmtH(view.other)} ч`} />
            <Kpi label="В выходные" value={fmtH(view.weekendHours)} unit="ч" tone={view.weekendHours > 0 ? 'fact' : undefined} highlight={view.weekendHours > 0} hint={`в ${view.workedWeekends} из ${view.weekendDays} выходных`} />
            <Kpi label="Журналы" value={view.observed} unit="дн." hint={`завершено ${view.completed} · будних дней в периоде ${view.weekdays}`} />
            <Kpi
              label="Охват анкетами"
              value={view.coverage == null ? '—' : view.coverage}
              unit="%"
              hint={`день ${view.got.daily}/${view.exp.daily} · нед. ${view.got.weekly}/${view.exp.weekly} · мес. ${view.got.monthly}/${view.exp.monthly}`}
            />
          </div>

          <Card
            title="Нагрузка и самочувствие по дням"
            extra={(
              <div className="legend">
                <span><span className="legend-dot" style={{ background: SCHOOL }} />в школе, ч</span>
                <span><span className="legend-dot" style={{ background: HOME }} />дома и другое, ч</span>
                <span><span className="legend-dot legend-dot--missing" />нет журнала</span>
              </div>
            )}
            style={{ marginBottom: 16 }}
          >
            <DayChart days={view.days} />
            <div className="muted" style={{ fontSize: 13, marginTop: 12 }}>
              Оценки 1–5 из ежедневной анкеты, только отправленные. Самооценка, не диагноз; пропуски не превращаются в нули.
            </div>
          </Card>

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

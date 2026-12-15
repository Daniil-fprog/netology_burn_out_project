import { useState } from 'react';
import dayjs from 'dayjs';
import { Link, useNavigate } from 'react-router-dom';
import { Empty, Skeleton } from 'antd';
import { ArrowRightOutlined, CheckCircleFilled, ClockCircleOutlined, RightOutlined, SmileOutlined } from '@ant-design/icons';
import { useSession } from '../../session/SessionContext';
import { useDailyRange, useSurveyResponses } from '../../api/queries';
import { formatTime as duration } from '../workload/journal';
import TeacherGuide from '../../components/TeacherGuide';
import { iso, periodLabel, periods, weekDays } from './metrics';
import { Browse, QueryIssue } from './shared';
import TeacherCalendar from './TeacherCalendar';

function difference(value, previous) {
  const delta = Math.round((value - previous) * 60);
  return delta ? (delta > 0 ? '+' : '') + duration(delta / 60) : 'Без изменений';
}

function Week({ today, days, school, teacherId, logs, current, previous, offset, setOffset, compare }) {
  const navigate = useNavigate();
  const before = useDailyRange(school.id, { teacherId, ...previous }, { enabled: compare });
  const rows = logs.data?.items ?? [];
  const max = Math.max(8, ...rows.map((r) => r.actual.total_hours));
  const summary = logs.data?.summary;
  const home = rows.reduce((total, row) => total + Number(row.actual.at_home_hours), 0);
  return (
    <section className="overview-panel week-panel">
      <div className="overview-head">
        <h2>Моя неделя</h2>
        <Browse offset={offset} setOffset={setOffset} unit="week"
          label={periodLabel({ dateFrom: current.dateFrom, dateTo: days[6].date })}
          first={school.started_on && current.dateFrom <= school.started_on} />
      </div>
      {logs.isError || logs.isPaused ? <QueryIssue query={logs} /> : !summary || logs.isPlaceholderData ? <Skeleton active /> : (
        <>
          <div className="week-metrics">
            <div>Всего за неделю<strong>{rows.length ? duration(summary.actual_hours) : '—'}</strong></div>
            <div>Дома<strong>{rows.length ? duration(home) : '—'}</strong></div>
            <div>В выходные<strong>{rows.some((r) => dayjs(r.work_date).isoWeekday() > 5) ? duration(summary.weekend_hours) : '—'}</strong></div>
          </div>
          {compare && <div className="week-compare">
            {before.isError || before.isPaused ? <QueryIssue query={before} title="Не удалось сравнить недели" />
              : before.isPending || before.isPlaceholderData ? 'Сравниваем недели…'
              : <><span>{dayjs(current.dateTo).isoWeekday() === 7 ? 'Предыдущая неделя' : 'За те же дни ранее'} · {periodLabel(previous)}</span>
                <b>{before.data.items.length ? duration(before.data.summary.actual_hours) : 'Нет записей'}</b>
                {!!rows.length && !!before.data.items.length && <span>
                  {difference(summary.actual_hours, before.data.summary.actual_hours)}
                </span>}
              </>}
          </div>}
          <div className="overview-plot">
            {days.map(({ day: d, date, row, disabled, future }) => {
              const actual = row?.actual;
              const atSchool = Number(actual?.at_school_hours || 0);
              const total = Number(actual?.total_hours || 0);
              return (
                <button key={date} type="button" className={d.isSame(today, 'day') ? 'is-today' : ''}
                  disabled={disabled}
                  aria-label={d.format('D MMMM') + (future ? ', будущий день' : actual ? ', ' + duration(total) : ', нет записи')}
                  onClick={() => navigate('/my/workload?date=' + date)}>
                  <span className="plot-time">{actual ? duration(total) : '·'}</span>
                  <span className="overview-column">
                    <i style={{ height: (total - atSchool) / max * 100 + '%' }} />
                    <i style={{ height: atSchool / max * 100 + '%' }} />
                  </span>
                  <span>{d.format('dd D')}</span>
                </button>
              );
            })}
          </div>
          <div className="week-caption">
            <span>В школе</span><span>Дома и другое</span>
            <Link to={'/analytics/teachers?from=' + current.dateFrom + '&to=' + current.dateTo}>Аналитика <ArrowRightOutlined /></Link>
          </div>
        </>
      )}
    </section>
  );
}

function Today({ today, schoolId, teacherId }) {
  const params = { teacherId, dateFrom: iso(today), dateTo: iso(today) };
  const logs = useDailyRange(schoolId, params);
  const responses = useSurveyResponses(schoolId, params);
  const log = logs.data?.items[0]?.actual;
  const survey = responses.data?.items.find((r) => r.cadence === 'daily' && ['draft', 'approved'].includes(r.status));
  const completed = log?.status === 'completed';
  const sent = survey?.status === 'approved';
  return (
    <section className="overview-panel today-panel">
      <div className="overview-head"><h2>Сегодня</h2>
        {logs.isSuccess && responses.isSuccess && !logs.isPlaceholderData && !responses.isPlaceholderData && (
          <span>{completed && sent ? 'Обе задачи выполнены' : `Выполнено ${Number(completed) + Number(sent)} из 2`}</span>
        )}
      </div>
      {logs.isError || logs.isPaused ? <QueryIssue query={logs} /> : logs.isPending ? <Skeleton active paragraph={{ rows: 1 }} /> : (
        <div className="today-action">
          {completed ? <CheckCircleFilled /> : <ClockCircleOutlined />}
          <div><h3>Журнал нагрузки</h3>
            <span>{log ? duration(log.total_hours) + (completed ? ' · день завершён' : ' · черновик') : 'Записей пока нет'}</span>
          </div>
          <Link to="/my/workload">{completed ? 'Открыть журнал' : log ? 'Продолжить запись' : 'Добавить работу'} <ArrowRightOutlined /></Link>
        </div>
      )}
      {responses.isError || responses.isPaused ? <QueryIssue query={responses} /> : responses.isPending ? <Skeleton active paragraph={{ rows: 1 }} /> : (
        <div className="today-action">
          {sent ? <CheckCircleFilled /> : <SmileOutlined />}
          <div><h3>Самочувствие</h3><span>{sent ? 'Анкета отправлена' : survey ? 'Сохранён черновик' : 'Ежедневная анкета'}</span></div>
          <Link to={sent ? '/history/' + survey.id : '/my/surveys'}>
            {sent ? 'Посмотреть ответы' : survey ? 'Продолжить анкету' : 'Заполнить анкету'} <ArrowRightOutlined />
          </Link>
        </div>
      )}
    </section>
  );
}

export default function TeacherHome({ today, show }) {
  const { school, teacherId } = useSession();
  const [offset, setOffset] = useState(0);
  const { current, previous } = periods(today, 'week', offset);
  const logs = useDailyRange(school.id, { teacherId, ...current }, { enabled: Boolean(teacherId) });
  if (!teacherId) return <Empty description="Попросите администратора связать аккаунт с профилем педагога" />;
  const days = weekDays(current.dateFrom, today, school.started_on, logs.data?.items);
  const history = '/history?tab=logs&logs-from=' + current.dateFrom + '&logs-to=' + current.dateTo;
  return (
    <>
      <TeacherGuide welcome />
      <div className="overview-grid">
        <Week {...{ today, days, school, teacherId, logs, current, previous, offset, setOffset }} compare={show('compare')} />
        <Today today={today} schoolId={school.id} teacherId={teacherId} />
      </div>
      <div className="overview-grid overview-secondary">
        {show('records') && <section className="overview-panel recent-logs">
          <div className="overview-head"><h2>Записи за неделю</h2><Link to={history}>История <ArrowRightOutlined /></Link></div>
          {logs.isError || logs.isPaused ? <QueryIssue query={logs} /> : logs.isPending || logs.isPlaceholderData ? <Skeleton active paragraph={{ rows: 7 }} /> : days.map(({ date, day, disabled, future, row }) => {
            const label = <b>{day.format('dd, D MMMM')}</b>;
            if (disabled) return (
              <div key={date} className="recent-log recent-log--inactive">
                {label}<span>{future ? 'Впереди' : 'До начала работы'}</span><b aria-hidden>—</b>
              </div>
            );
            return (
              <Link key={date} to={'/my/workload?date=' + date} className="recent-log">
                {label}<span>{row?.day_type}</span>
                <span>{!row ? 'Нет записи' : row.actual.status === 'completed' ? 'Завершён' : 'Черновик'}</span>
                <b>{row ? duration(row.actual.total_hours) : 'Добавить'}</b><RightOutlined />
              </Link>
            );
          })}
        </section>}
        {show('calendar') && <TeacherCalendar {...{ today, school, teacherId }} />}
      </div>
    </>
  );
}

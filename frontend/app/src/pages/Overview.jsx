import { useState } from 'react';
import dayjs from 'dayjs';
import { Link, useNavigate } from 'react-router-dom';
import { Alert, Button, Empty, Skeleton } from 'antd';
import {
  ArrowRightOutlined, BankOutlined, CheckCircleFilled, ClockCircleOutlined, LeftOutlined,
  LineChartOutlined, RightOutlined, SmileOutlined, TeamOutlined, UserOutlined,
} from '@ant-design/icons';
import { useSession } from '../session/SessionContext';
import { useCompletion, useDailyRange, useSurveyResponses, useTeachers, useUsers } from '../api/queries';
import { PageHead, fmtN } from '../components/common';
import './overview.css';

const iso = (d) => d.format('YYYY-MM-DD');

function duration(hours) {
  const minutes = Math.round(hours * 60);
  if (!minutes) return '0 ч';
  return [minutes >= 60 && Math.floor(minutes / 60) + ' ч', minutes % 60 && minutes % 60 + ' мин'].filter(Boolean).join(' ');
}

function QueryIssue({ query }) {
  return <Alert type="warning" message="Не удалось загрузить данные" action={<Button onClick={() => query.refetch()}>Повторить</Button>} />;
}

function Week({ today, schoolId, teacherId }) {
  const navigate = useNavigate();
  const [offset, setOffset] = useState(0);
  const monday = today.startOf('isoWeek').add(offset, 'week');
  const days = Array.from({ length: 7 }, (_, i) => monday.add(i, 'day'));
  const logs = useDailyRange(schoolId, { teacherId, dateFrom: iso(monday), dateTo: iso(offset ? days[6] : today) });
  const rows = logs.data?.items ?? [];
  const max = Math.max(8, ...rows.map((r) => r.actual.total_hours));
  const summary = logs.data?.summary;
  const home = rows.reduce((total, row) => total + Number(row.actual.at_home_hours), 0);
  return (
    <section className="overview-panel week-panel">
      <div className="overview-head">
        <h2>Моя неделя</h2>
        <div className="week-browse">
          <Button type="text" icon={<LeftOutlined />} aria-label="Предыдущая неделя" onClick={() => setOffset(offset - 1)} />
          <span>{monday.format('D MMM')} – {days[6].format('D MMM')}</span>
          <Button type="text" icon={<RightOutlined />} disabled={!offset} aria-label="Следующая неделя" onClick={() => setOffset(offset + 1)} />
        </div>
      </div>
      {logs.isError ? <QueryIssue query={logs} /> : !summary || logs.isPlaceholderData ? <Skeleton active /> : (
        <>
          <div className="week-metrics">
            <div>Всего за неделю<strong>{rows.length ? duration(summary.actual_hours) : '—'}</strong></div>
            <div>Дома<strong>{rows.length ? duration(home) : '—'}</strong></div>
            <div>В выходные<strong>{rows.some((r) => dayjs(r.work_date).isoWeekday() > 5) ? duration(summary.weekend_hours) : '—'}</strong></div>
          </div>
          <div className="overview-plot">
            {days.map((d) => {
              const actual = rows.find((r) => r.work_date === iso(d))?.actual;
              const school = Number(actual?.at_school_hours || 0);
              const total = Number(actual?.total_hours || 0);
              return (
                <button key={iso(d)} type="button" className={d.isSame(today, 'day') ? 'is-today' : ''}
                  disabled={d.isAfter(today, 'day')}
                  aria-label={d.format('D MMMM') + (actual ? ', ' + duration(total) : ', нет записи')}
                  onClick={() => navigate('/my/workload?date=' + iso(d))}>
                  <span>{actual ? fmtN(total) : '·'}</span>
                  <span className="overview-column">
                    <i style={{ height: (total - school) / max * 100 + '%' }} />
                    <i style={{ height: school / max * 100 + '%' }} />
                  </span>
                  <span>{d.format('dd')}</span>
                </button>
              );
            })}
          </div>
          <div className="week-caption">
            <span>В школе</span><span>Дома и другое</span>
            <Link to="/analytics/teachers">Аналитика <ArrowRightOutlined /></Link>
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
      <div className="overview-head"><h2>Сегодня</h2><span>{today.format('D MMMM')}</span></div>
      {logs.isError ? <QueryIssue query={logs} /> : logs.isPending ? <Skeleton active paragraph={{ rows: 1 }} /> : (
        <div className="today-action">
          {completed ? <CheckCircleFilled /> : <ClockCircleOutlined />}
          <div><h3>Журнал нагрузки</h3>
            <span>{log ? duration(log.total_hours) + (completed ? ' · день завершён' : ' · черновик') : 'Записей пока нет'}</span>
          </div>
          <Link to="/my/workload">{completed ? 'Открыть журнал' : log ? 'Продолжить запись' : 'Добавить работу'} <ArrowRightOutlined /></Link>
        </div>
      )}
      {responses.isError ? <QueryIssue query={responses} /> : responses.isPending ? <Skeleton active paragraph={{ rows: 1 }} /> : (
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

function TeacherHome({ today }) {
  const { school, teacherId } = useSession();
  const week = today.startOf('isoWeek');
  const logs = useDailyRange(school.id, { teacherId, dateFrom: iso(week), dateTo: iso(today) }, { enabled: Boolean(teacherId) });
  if (!teacherId) return <Empty description="Попросите администратора связать аккаунт с профилем педагога" />;
  const entries = [...(logs.data?.items ?? [])].reverse();
  return (
    <>
      <div className="overview-grid">
        <Week today={today} schoolId={school.id} teacherId={teacherId} />
        <Today today={today} schoolId={school.id} teacherId={teacherId} />
      </div>
      <section className="overview-panel recent-logs">
        <div className="overview-head"><h2>Записи за неделю</h2><Link to="/history?tab=logs">История <ArrowRightOutlined /></Link></div>
        {logs.isError ? <QueryIssue query={logs} /> : logs.isPending ? <Skeleton active /> : entries.length ? entries.map(({ work_date, actual, day_type }) => (
          <Link key={work_date} to={'/my/workload?date=' + work_date} className="recent-log">
            <b>{dayjs(work_date).format('dd, D MMMM')}</b><span>{day_type}</span>
            <span>{actual.status === 'completed' ? 'Завершён' : 'Черновик'}</span>
            <b>{duration(actual.total_hours)}</b><RightOutlined />
          </Link>
        )) : <p>Начните неделю с <Link to="/my/workload">первой записи в журнале</Link>.</p>}
      </section>
    </>
  );
}

function StaffHome({ today }) {
  const { school, schools, role } = useSession();
  const admin = role === 'system_admin';
  const stats = role !== 'director' && Boolean(school);
  const people = useUsers({ enabled: admin });
  const teachers = useTeachers(school?.id, { pageSize: 5 });
  const period = { dateFrom: iso(today.startOf('isoWeek')), dateTo: iso(today) };
  const logs = useDailyRange(school?.id, { ...period, pageSize: 1 }, { enabled: stats });
  const surveys = useCompletion(school?.id, period, { enabled: stats });
  const figures = [
    { icon: <BankOutlined />, label: 'Доступные школы', value: schools.length, path: '/schools' },
    { icon: <TeamOutlined />, label: 'Педагоги школы', value: teachers.isPlaceholderData ? null : teachers.data?.total, path: '/schools', query: teachers },
    ...(admin ? [{ icon: <UserOutlined />, label: 'Все пользователи', value: people.data?.length, path: '/settings/users', query: people }] : []),
  ];
  return (
    <>
      <div className="staff-links">
        {figures.map(({ label, icon, path, value, query }) => (
          <Link key={label} className="overview-panel" to={path}>{icon}<span>{label}</span><strong>{query?.isError ? 'Ошибка' : value ?? '—'}</strong><ArrowRightOutlined /></Link>
        ))}
      </div>
      {stats && <section className="overview-panel">
        <div className="overview-head"><h2>Неделя школы</h2><span>{today.startOf('isoWeek').format('D MMM')} – {today.format('D MMM')}</span></div>
        {logs.isPlaceholderData || surveys.isPlaceholderData ? <Skeleton active /> : logs.isError || surveys.isError ? <QueryIssue query={logs.isError ? logs : surveys} /> : (
          <div className="week-metrics">
            <div>Общая нагрузка<strong>{logs.data?.summary.observed_days ? duration(logs.data.summary.actual_hours) : '—'}</strong></div>
            <div>Завершено дней<strong>{logs.data?.summary.completed_days ?? '—'}</strong></div>
            <div>Анкет отправлено<strong>{surveys.data?.items.reduce((n, x) => n + x.completed, 0) ?? '—'}</strong></div>
          </div>
        )}
        <Link to="/history">Открыть историю <ArrowRightOutlined /></Link>
      </section>}
      <section className="overview-panel">
        <div className="overview-head"><h2>{school?.name || 'Школы'}</h2><Link to="/schools">Школы и педагоги <ArrowRightOutlined /></Link></div>
        {!school ? <p>Добавьте школу, чтобы создать профили преподавателей.</p>
          : teachers.isError ? <QueryIssue query={teachers} /> : teachers.isPending || teachers.isPlaceholderData ? <Skeleton active /> : teachers.data.items.length
            ? teachers.data.items.map((t) => (
              <div key={t.id} className="staff-teacher"><b>{t.full_name || t.external_id}</b><span>{t.subject}</span>
                {stats && <Link to={'/analytics/teachers/' + t.id} aria-label={'Аналитика ' + t.full_name}><LineChartOutlined /> Аналитика</Link>}
              </div>
            )) : <p>В этой школе пока нет педагогов.</p>}
      </section>
    </>
  );
}

export default function Overview() {
  const { role, user, school } = useSession();
  const today = dayjs();
  return (
    <div className="page overview">
      <PageHead title={role === 'teacher' ? 'Мой обзор' : 'Обзор'}
        sub={today.format('dddd, D MMMM YYYY') + ' · ' + (school?.name || user.name)} />
      {role === 'teacher' && school?.archived ? (
        <section className="overview-panel">
          <h2>Записи за время работы в школе</h2>
          <p><Link to="/history">Анкеты и журналы нагрузки <ArrowRightOutlined /></Link></p>
          <Link to="/analytics/teachers">Аналитика <ArrowRightOutlined /></Link>
        </section>
      ) : role === 'teacher' ? <TeacherHome today={today} /> : <StaffHome today={today} />}
    </div>
  );
}

import { useState } from 'react';
import { Link } from 'react-router-dom';
import dayjs from 'dayjs';
import { Grid, Segmented, Select } from 'antd';
import { ArrowRightOutlined, BankOutlined, TeamOutlined, UserOutlined } from '@ant-design/icons';
import { BarChart, Bar, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useSession } from '../../session/SessionContext';
import { useUsers } from '../../api/queries';
import SearchInput from '../../components/SearchInput';
import { matchesDirectorySearch, useTeacherDirectory } from '../directoryData';
import { formatTime } from '../workload/journal';
import { Browse, PagedList, PersonName, QueryContent, QueryIssue } from './shared';
import { iso, periods, periodLabel } from './metrics';
import { SchoolMetrics, useSchoolSummary } from './SchoolMetrics';

function StaffLinks({ directory }) {
  const { schools, role } = useSession();
  const admin = role === 'system_admin';
  const people = useUsers({ enabled: admin });
  const figures = [
    { icon: <BankOutlined />, label: 'Доступные школы', value: schools.length, path: '/schools' },
    { icon: <TeamOutlined />, label: 'Активные педагоги', value: directory.data?.filter((t) => t.is_active).length, path: '/schools', query: directory },
    ...(admin ? [{ icon: <UserOutlined />, label: 'Все пользователи', value: people.data?.length, path: '/settings/users', query: people }] : []),
  ];
  return (
    <div className="staff-links">
      {figures.map(({ label, icon, path, value, query }) => (
        <Link key={label} className="overview-panel" to={path}>{icon}<span>{label}</span>
          <strong>{query?.isError ? 'Ошибка' : value ?? '—'}</strong><ArrowRightOutlined />
        </Link>
      ))}
    </div>
  );
}

function Trend({ data, range }) {
  const compact = !Grid.useBreakpoint().sm;
  const first = dayjs(range.dateFrom);
  const count = dayjs(range.dateTo).diff(first, 'day') + 1;
  const points = Array.from({ length: count }, (_, i) => {
    const date = iso(first.add(i, 'day'));
    const entry = data.byDate.get(date);
    return { date, hours: entry?.hours, home: entry?.home };
  });
  return (
    <section className="overview-panel">
      <div className="overview-head"><h2>Динамика нагрузки</h2><span>Часы по дням</span></div>
      {data.hours == null ? <p className="muted">За период нет записей.</p>
        : data.hours === 0 ? <p className="muted">В журналах за период указано 0 часов.</p>
        : <>
          <ResponsiveContainer className="overview-chart" width="100%" height={206}>
            <BarChart data={points} barCategoryGap="12%" barGap={0} maxBarSize={44}>
              <XAxis dataKey="date" tickFormatter={(v) => dayjs(v).format('DD.MM')} tick={{ fill: 'var(--muted)', fontSize: 12 }} minTickGap={16} />
              <YAxis width={42} tick={{ fill: 'var(--muted)', fontSize: 12 }} axisLine={false} tickLine={false} />
              <Tooltip formatter={formatTime} cursor={{ fill: 'var(--soft)' }} labelFormatter={(v) => dayjs(v).format('D MMMM')}
                position={compact ? { x: 6 } : undefined} isAnimationActive={false}
                wrapperStyle={{ maxWidth: 'calc(100% - 54px)' }}
                contentStyle={{ background: 'var(--surface)', borderColor: 'var(--border)', whiteSpace: 'normal', fontSize: 13 }}
                itemStyle={{ color: 'var(--text)' }} />
              <Bar name="Дома" dataKey="home" fill="#d97c28" isAnimationActive={false} radius={[4, 4, 0, 0]} />
              <Bar name="Всего" dataKey="hours" fill="#f6c597" isAnimationActive={false} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
          <div className="week-caption"><span>Дома</span><span>Всего</span></div>
        </>}
    </section>
  );
}

function Progress({ label, value, total }) {
  return (
    <div className="overview-progress">
      <span>{label}</span><b>{total ? value + ' / ' + total : '—'}</b>
      {total > 0 && <progress aria-label={label} max={total} value={Math.min(value, total)} />}
    </div>
  );
}

function reportLink(id, range) {
  return '/analytics/teachers/' + id + '?from=' + range.dateFrom + '&to=' + range.dateTo;
}

function StaffRoster({ people, profiles, range }) {
  const [search, setSearch] = useState('');
  const matches = people.filter(({ id }) => {
    const teacher = profiles.get(id);
    return matchesDirectorySearch(search, teacher?.full_name, teacher?.external_id, teacher?.subject);
  });
  return (
    <>
      <div className="overview-filters">
        <SearchInput aria-label="Поиск педагогов" placeholder="Имя, код или предмет" value={search} onSearch={setSearch} />
        <span className="muted">Найдено {matches.length}</span>
      </div>
      <PagedList key={search} items={matches} empty={search ? 'Педагогов не найдено.' : 'Нет ожидаемых записей или анкет за период.'}>
        {(person) => (
          <Link key={person.id} to={reportLink(person.id, range)} className="overview-person-row">
            <PersonName person={profiles.get(person.id) ?? person} />
            <Progress label="Журналы" value={Math.min(person.days, person.expectedDays)} total={person.expectedDays} />
            <Progress label="Анкеты" value={person.surveys} total={person.expectedSurveys} />
            <ArrowRightOutlined />
          </Link>
        )}
      </PagedList>
    </>
  );
}

function Comparison({ range, selected, data }) {
  const other = useSchoolSummary(selected.id, range);
  const { school } = useSession();
  return (
    <QueryContent query={other}>{(summary) => (
      <>
        <h3>{school.name}</h3>
        <SchoolMetrics data={data} compact />
        <h3>{selected.name}</h3>
        {summary.people.length ? <SchoolMetrics data={summary} compact /> : <p className="muted">Нет данных за период.</p>}
      </>
    )}</QueryContent>
  );
}

function CompareSchools({ range, data, id, setId }) {
  const { school, schools } = useSession();
  const choices = schools.filter((item) => item.id !== school.id);
  const selected = choices.find((item) => item.id === id);
  return (
    <section className="overview-panel">
      <div className="overview-head">
        <h2>Сравнение школ</h2>
        <Select aria-label="Школа для сравнения" placeholder="Выберите школу" showSearch allowClear optionFilterProp="label"
          value={selected?.id} onChange={setId} options={choices.map((item) => ({ value: item.id, label: item.name }))} />
      </div>
      {selected && <Comparison range={range} selected={selected} data={data} />}
    </section>
  );
}

export default function StaffHome({ today, show }) {
  const { school, schools } = useSession();
  const [unit, setUnit] = useState('week');
  const [offset, setOffset] = useState(0);
  const [comparisonId, setComparisonId] = useState();
  const { current, previous } = periods(today, unit, offset);
  const directory = useTeacherDirectory(school.id);
  const profiles = new Map(directory.data?.map((teacher) => [teacher.id, teacher]));
  const stats = useSchoolSummary(school.id, current);
  const before = useSchoolSummary(school.id, previous, show('compare'));
  return (
    <>
      <StaffLinks directory={directory} />
      <section className="overview-panel" data-tour="staff-summary">
        <div className="overview-head">
          <h2>Нагрузка школы</h2>
          <Link to={'/history?tab=logs&logs-from=' + current.dateFrom + '&logs-to=' + current.dateTo}>История <ArrowRightOutlined /></Link>
        </div>
        <div className="overview-period" data-tour="staff-period">
          <Segmented value={unit} aria-label="Период обзора" onChange={(value) => { setUnit(value); setOffset(0); }}
            options={[{ label: 'Неделя', value: 'week' }, { label: 'Месяц', value: 'month' }, { label: 'Квартал', value: 'quarter' }]} />
          <Browse {...{ unit, offset, setOffset }} label={periodLabel(current)} />
        </div>
        <QueryContent query={stats}>{(data) => (
          <>
            {show('compare') && (before.isError ? <QueryIssue query={before} title="Не удалось загрузить предыдущий период" />
              : <p className="muted">{before.isPending ? 'Загружаем предыдущий период…' :
                (before.data?.people.length ? 'Для сравнения · ' : 'Нет данных для сравнения · ') + periodLabel(previous)}</p>)}
            {!data.people.length && <p className="muted">В этом периоде нет данных.</p>}
            <SchoolMetrics data={data} before={show('compare') && !before.isError && before.data?.people.length ? before.data : null} />
            <details className="overview-method">
              <summary>Как считаются показатели</summary>
              <p>Средняя нагрузка за период учитывает педагогов с записями, включая черновики. Доля дома — часть всех часов в журналах.</p>
              <p>Журналы считаются по завершённым будням. Анкеты учитываются в пределах ожидаемого числа для каждого вида у каждого педагога. Всего отправлено анкет — {data.sent}.</p>
              <p>Учитываются периоды работы до архивации и после восстановления. Для неполного периода берём столько же дней с начала предыдущего, если позволяет его длина.</p>
            </details>
          </>
        )}</QueryContent>
      </section>
      {stats.data && !stats.isError && <>
        <div className="overview-grid overview-secondary">
          {show('trend') && <Trend range={current} data={stats.data} />}
          {show('weekends') && <section className="overview-panel">
            <div className="overview-head"><h2>Работа в выходные</h2><span>Педагогов {stats.data.weekends.length}</span></div>
            <QueryContent query={directory}>{() => (
              <PagedList key={current.dateFrom} items={stats.data.weekends} empty="В субботу и воскресенье часы не указаны.">
                {(p) => <Link key={p.id} className="staff-teacher" to={reportLink(p.id, current)}>
                  <PersonName person={profiles.get(p.id) ?? p} /><b>{formatTime(p.weekend)}</b>
                </Link>}
              </PagedList>
            )}</QueryContent>
          </section>}
        </div>
        {show('roster') && <section className="overview-panel" data-tour="staff-roster">
          <div className="overview-head"><h2>Заполнение по педагогам</h2><Link to="/schools">Все педагоги <ArrowRightOutlined /></Link></div>
          <QueryContent query={directory}>{() => <StaffRoster key={current.dateFrom + unit} profiles={profiles} people={stats.data.people} range={current} />}</QueryContent>
        </section>}
        {schools.length > 1 && show('schools') && (
          <CompareSchools range={current} data={stats.data} id={comparisonId} setId={setComparisonId} />
        )}
      </>}
    </>
  );
}

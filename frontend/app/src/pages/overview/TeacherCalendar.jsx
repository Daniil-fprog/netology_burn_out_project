import { useState } from 'react';
import dayjs from 'dayjs';
import { Link } from 'react-router-dom';
import { useDailyRange } from '../../api/queries';
import { calendarDays, iso } from './metrics';
import { Browse, QueryContent } from './shared';

export default function TeacherCalendar({ today, school, teacherId }) {
  const [offset, setOffset] = useState(0);
  const month = today.startOf('month').add(offset, 'month');
  const query = useDailyRange(school.id, { teacherId, dateFrom: iso(month), dateTo: iso(offset ? month.endOf('month') : today) });
  return (
    <section className="overview-panel">
      <div className="overview-head">
        <h2>Пропущенные дни</h2>
        <Browse offset={offset} setOffset={setOffset} label={month.format('MMMM YYYY')}
          first={school.started_on && iso(month) <= school.started_on} />
      </div>
      <QueryContent query={query}>{({ items }) => {
        const days = calendarDays(month, today, school.started_on, items);
        return (
          <>
            <div className="overview-calendar">
              {Array.from({ length: 7 }, (_, i) => <small key={i}>{month.startOf('isoWeek').add(i, 'day').format('dd')}</small>)}
              {days.map(({ date, disabled, status, missing }, index) => {
                const state = missing ? 'missing' : status === 'completed' ? 'done' : status ? 'draft' : '';
                const label = { missing: 'Нет записи', done: 'Завершён', draft: 'Черновик' }[state] || 'Нет записи';
                const style = !index ? { gridColumn: month.isoWeekday() } : undefined;
                return disabled ? <span key={date} style={style}>{index + 1}</span> : (
                  <Link key={date} style={style} to={'/my/workload?date=' + date} data-state={state}
                    aria-current={date === iso(today) ? 'date' : undefined}
                    aria-label={dayjs(date).format('D MMMM') + ', ' + label}>{index + 1}</Link>
                );
              })}
            </div>
            <div className="overview-key">
              <span data-state="missing">Пропущено {days.filter((d) => d.missing).length}</span>
              <span data-state="draft">Черновики</span><span data-state="done">Завершено</span>
            </div>
            <small className="muted">Отмечены будни без записи до сегодняшнего дня. Нажмите на дату, чтобы открыть журнал.</small>
          </>
        );
      }}</QueryContent>
    </section>
  );
}

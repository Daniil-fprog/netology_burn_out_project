import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Spin } from 'antd';
import dayjs from 'dayjs';
import { useDailyRange } from '../../api/queries';
import { displayDuration, PLACES } from './journal';
import { unchangedSelection, weekPlan } from './schedule';

export default function RepeatWeek({ date, today, schoolId, teacherId, startedOn, workTypes, occupied, onRepeat }) {
  const start = dayjs(date).startOf('isoWeek');
  const query = useDailyRange(schoolId, {
    teacherId, dateFrom: start.subtract(7, 'day').format('YYYY-MM-DD'), dateTo: start.add(6, 'day').format('YYYY-MM-DD'),
  });
  const [excluded, setExcluded] = useState([]);
  const [changed, setChanged] = useState(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  if (query.isError) return <Alert type="error" showIcon message="Не удалось проверить расписание"
    action={<Button onClick={() => query.refetch()}>Повторить</Button>} />;
  if (!query.data || query.isPlaceholderData) return <Spin />;

  const plan = (items) => weekPlan({ start, items, today, startedOn, workTypes, occupied });
  const days = plan(query.data.items);
  const selected = days.filter((day) => !day.issue && !excluded.includes(day.date));
  const confirm = async () => {
    const latest = await query.refetch();
    if (!mounted.current || latest.isError) return;
    if (!unchangedSelection(selected, plan(latest.data.items))) {
      setChanged(true);
      return;
    }
    onRepeat(selected);
  };

  return (
    <>
      <p>Проверьте работы за предыдущую неделю. Выберите даты для переноса времени и места работы без комментариев.</p>
      <ul className="journal-repeat">
        {days.map((day) => (
          <li key={day.date}>
            <Checkbox checked={!day.issue && !excluded.includes(day.date)} disabled={Boolean(day.issue) || query.isFetching}
              onChange={({ target }) => setExcluded(target.checked ? excluded.filter((d) => d !== day.date) : [...excluded, day.date])}>
              {day.weekday}, {dayjs(day.date).format('D MMMM')}
            </Checkbox>
            {day.issue ? <span className="journal-muted">{day.issue}</span> : (
              <>
                <b className="journal-time">{displayDuration(day.total)}</b>
                <div className="journal-repeat-details">
                  <span className="journal-muted">Из записи за {dayjs(day.source).format('D MMMM')}</span>
                  {day.rows.map((row, index) => {
                    const type = workTypes.find((item) => item.id === row.workTypeId);
                    return <div key={index}>{type.name} · {displayDuration(row.hours)} · {PLACES.find((place) => place.value === row.place).label}
                      {type.requires_comment && <span className="journal-muted"> (нужен комментарий)</span>}</div>;
                  })}
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
      {changed && <Alert type="warning" showIcon message="Записи изменились. Проверьте обновлённый список и подтвердите выбор ещё раз." />}
      {days.some((day) => !day.issue) ? (
        <>
          <p>Черновики останутся в этой вкладке. Чтобы отправить их в журнал, откройте и сохраните каждый день отдельно.</p>
          <Button type="primary" loading={query.isFetching} disabled={!selected.length} onClick={confirm}>
            Создать черновики ({selected.length})
          </Button>
        </>
      ) : <p>На выбранной неделе нет подходящих дней.</p>}
    </>
  );
}

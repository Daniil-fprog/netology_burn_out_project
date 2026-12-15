import dayjs from 'dayjs';
import { useState } from 'react';
import { Alert, Button, Card, Segmented, Skeleton } from 'antd';
import { useWorkloadAndWellbeing } from '../api/queries';
import { formatTime } from './workload/journal';
import { fmtH, fmtN } from '../components/common';
import { comparisonValues, difference } from './reports/metrics';
import { dailyPattern, previousRange, summarize } from './insights';

const iso = (d) => d.format('YYYY-MM-DD');
const measures = [['hours', 'Время работы'], ['days', 'Дней с записями'], ['responses', 'Ежедневных анкет'], ['fatigue', 'Усталость, среднее'], ['stress', 'Стресс, среднее']];

export default function PeriodComparison({ schoolId, teacherId, range, rows }) {
  const [start, end] = previousRange(range);
  const previous = useWorkloadAndWellbeing(schoolId, teacherId, { dateFrom: iso(start), dateTo: iso(end) });
  const pattern = dailyPattern(rows);
  const current = comparisonValues(rows);
  const before = comparisonValues(previous.data ?? []);
  const change = difference(current.hours, before.hours);
  const comparable = measures.some(([key]) => difference(current[key], before[key]) != null);
  const dates = ([from, to]) => `${from.format('D MMM YYYY')} – ${to.format('D MMM YYYY')}`;
  return (
    <Card className="comparison" title="Что изменилось">
      <div className="comparison-dates">
        <span>Раньше · {dates([start, end])}</span><span>Сейчас · {dates(range)}</span>
      </div>
      {previous.isError || previous.isPaused ? <Alert type="warning" message="Не удалось загрузить прошлый период" action={<Button onClick={() => previous.refetch()}>Повторить</Button>} />
        : previous.isPending || previous.isPlaceholderData ? <Skeleton active /> : (
          <>
            {!comparable ? (
              <p>{!rows.length ? 'За выбранный период нет записей для сравнения.'
                : previous.data?.length ? 'У периодов нет общих показателей для сравнения.' : 'За прошлый период нет записей для сравнения.'}</p>
            ) : change != null && (
              <p>{Math.round(Math.abs(change) * 60) === 0 ? 'Время работы не изменилось.' : (
                <>За выбранный период записано на <b>{formatTime(Math.abs(change))}</b> {change > 0 ? 'больше' : 'меньше'} работы.</>
              )} Дней с записями было {before.days}, сейчас {current.days}.</p>
            )}
            <table>
              <thead><tr><th>Показатель</th><th>Раньше</th><th>Сейчас</th><th>Разница</th></tr></thead>
              <tbody>
                {measures.map(([key, label]) => {
                  const diff = difference(current[key], before[key]);
                  const format = key === 'hours' ? formatTime : key === 'days' || key === 'responses' ? fmtN : fmtH;
                  const plus = key === 'hours' ? Math.round(diff * 60) > 0 : diff >= 0.005;
                  return (
                    <tr key={key}><th scope="row">{label}</th>
                      <td>{format(before[key])}</td>
                      <td>{format(current[key])}</td>
                      <td>{plus ? '+' : ''}{format(diff)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p>Прочерк означает, что для этого показателя недостаточно данных.</p>
          </>
        )}
      {pattern && <p>Самый загруженный день по средним часам — {dayjs().day(pattern.day).format('dddd')} ({formatTime(pattern.mean)}).
        Учтены дни недели с двумя и более записями.</p>}
    </Card>
  );
}

function showLatestWeek(grid) {
  if (grid) grid.scrollLeft = grid.scrollWidth;
}

export function AnnualMap({ schoolId, teacherId, onPick }) {
  const [metric, setMetric] = useState('hours');
  const today = dayjs();
  const first = today.subtract(1, 'year').add(1, 'day');
  const query = useWorkloadAndWellbeing(schoolId, teacherId, { dateFrom: iso(first), dateTo: iso(today) });
  const values = new Map((query.data ?? []).map((row) => [row.date, summarize([row])[metric]]));
  const days = Array.from({ length: today.diff(first, 'day') + 1 }, (_, i) => first.add(i, 'day'));
  return (
    <Card className="annual" title="Последние 12 месяцев" extra={
      <Segmented aria-label="Показатель за год" value={metric} onChange={setMetric}
        options={[{ label: 'Часы', value: 'hours' }, { label: 'Усталость', value: 'fatigue' }, { label: 'Стресс', value: 'stress' }]} />
    }>
      {query.isError ? <Alert message="Не удалось загрузить год" action={<Button onClick={() => query.refetch()}>Повторить</Button>} />
        : query.isPending || query.isPlaceholderData ? <Skeleton active /> : (
          <>
            <div className="annual-grid" ref={showLatestWeek}>
              {days.map((d, i) => {
                const value = values.get(iso(d));
                const label = d.format('D MMMM YYYY') + ' · ' + (value == null ? 'нет данных' : metric === 'hours' ? formatTime(value) : value + ' из 5');
                const ratio = value == null ? 0 : Math.min(1, value / (metric === 'hours' ? 12 : 5));
                return (
                  <button key={iso(d)} aria-label={label} title={label} disabled={value == null}
                    style={{ gridRowStart: i === 0 ? d.isoWeekday() : undefined,
                      background: value == null ? undefined : 'color-mix(in srgb, var(--primary) ' + (20 + ratio * 80) + '%, var(--surface))' }}
                    onClick={() => onPick(d)} />
                );
              })}
            </div>
            <div className="annual-guide"><span>{first.format('D MMM YYYY')}</span><span>Насыщеннее цвет — выше значение. Выберите день для деталей.</span><span>{today.format('D MMM YYYY')}</span></div>
          </>
        )}
    </Card>
  );
}

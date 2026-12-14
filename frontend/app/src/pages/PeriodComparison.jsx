import dayjs from 'dayjs';
import { useState } from 'react';
import { Alert, Button, Card, Segmented, Skeleton } from 'antd';
import { useWorkloadAndWellbeing } from '../api/queries';
import { fmtH } from '../components/common';
import { dailyPattern, previousRange, summarize } from './insights';

const iso = (d) => d.format('YYYY-MM-DD');
const measures = [['hours', 'Всего часов'], ['days', 'Дней с записями'], ['responses', 'Ежедневных анкет'], ['fatigue', 'Усталость, среднее'], ['stress', 'Стресс, среднее']];

export default function PeriodComparison({ schoolId, teacherId, range, rows }) {
  const [start, end] = previousRange(range);
  const previous = useWorkloadAndWellbeing(schoolId, teacherId, { dateFrom: iso(start), dateTo: iso(end) });
  const pattern = dailyPattern(rows);
  const current = summarize(rows);
  const before = summarize(previous.data ?? []);
  return (
    <Card className="comparison" title="Что изменилось" extra={<span className="muted">Прошлый период · {start.format('D MMM YYYY')} – {end.format('D MMM YYYY')}</span>}>
      {previous.isError ? <Alert type="warning" message="Нет данных для сравнения" action={<Button onClick={() => previous.refetch()}>Повторить</Button>} />
        : previous.isPending || previous.isPlaceholderData ? <Skeleton active /> : (
          <table>
            <thead><tr><th>Показатель</th><th>Раньше</th><th>Сейчас</th><th>Разница</th></tr></thead>
            <tbody>
              {measures.map(([key, label]) => {
                const diff = current[key] == null || before[key] == null ? null : current[key] - before[key];
                const count = key === 'days' || key === 'responses';
                return (
                  <tr key={key}><th>{label}</th>
                    <td>{count ? before[key] : fmtH(before[key])}</td>
                    <td>{count ? current[key] : fmtH(current[key])}</td>
                    <td>{fmtH(diff, { sign: true })}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      {pattern && <p>Самый загруженный день по средним часам — {dayjs().day(pattern.day).format('dddd')} ({fmtH(pattern.mean)} ч).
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
                const label = d.format('D MMMM YYYY') + ' · ' + (value == null ? 'нет данных' : metric === 'hours' ? fmtH(value) + ' ч' : value + ' из 5');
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

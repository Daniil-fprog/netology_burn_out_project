import { useState } from 'react';
import dayjs from 'dayjs';
import { Button, DatePicker } from 'antd';
import { CalendarOutlined, LeftOutlined, RightOutlined } from '@ant-design/icons';

export const dateKey = (date) => date.format('YYYY-MM-DD');
const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

function parseDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) return null;
  const date = dayjs(value);
  return date.isValid() && dateKey(date) === value && !date.isAfter(dayjs(), 'day') ? date : null;
}

export function historyRange(from, to) {
  const start = parseDate(from);
  const end = parseDate(to);
  const today = dayjs();
  return start && end && !start.isAfter(end, 'day') ? [start, end] : [today.subtract(29, 'day'), today];
}

function DayCalendar({ range, onChange }) {
  const [month, setMonth] = useState(() => range[1].startOf('month'));
  const today = dayjs();
  const offset = (month.day() + 6) % 7;
  const days = Array.from({ length: month.daysInMonth() }, (_, index) => month.date(index + 1));
  return (
    <div className="mera-history-calendar" aria-label="Календарь истории">
      <div className="mera-calendar-header">
        <Button size="small" type="text" icon={<LeftOutlined />} aria-label="Предыдущий месяц" onClick={() => setMonth(month.subtract(1, 'month'))} />
        <strong aria-live="polite">{month.format('MMMM YYYY')}</strong>
        <Button size="small" type="text" icon={<RightOutlined />} aria-label="Следующий месяц"
          disabled={!month.isBefore(today, 'month')} onClick={() => setMonth(month.add(1, 'month'))} />
      </div>
      <div className="mera-calendar-days">
        {weekdays.map((day) => <span key={day} className="mera-calendar-weekday">{day}</span>)}
        {days.map((day, index) => (
          <button
            key={dateKey(day)}
            type="button"
            style={index === 0 ? { gridColumn: offset + 1 } : undefined}
            disabled={day.isAfter(today, 'day')}
            aria-label={day.format('D MMMM YYYY')}
            aria-current={day.isSame(today, 'day') ? 'date' : undefined}
            aria-pressed={!day.isBefore(range[0], 'day') && !day.isAfter(range[1], 'day')}
            onClick={() => onChange([day, day])}
          >{day.date()}</button>
        ))}
      </div>
    </div>
  );
}

export default function HistoryPeriod({ range, onChange, calendarId, label }) {
  const [showCalendar, setShowCalendar] = useState(false);
  const today = dayjs();
  const presets = [
    ['7 дней', today.subtract(6, 'day')],
    ['30 дней', today.subtract(29, 'day')],
    ['Этот месяц', today.startOf('month')],
  ];
  return (
    <div className="mera-history-period" role="group" aria-label={label}>
      <strong className="mera-history-period-label">{label}</strong>
      <div className="mera-history-date-controls">
        <DatePicker.RangePicker
          aria-label={label}
          value={range}
          format="D MMM YYYY"
          allowClear={false}
          disabledDate={(date) => date.isAfter(today, 'day')}
          onChange={(dates) => { if (dates?.[0] && dates?.[1]) onChange(dates); }}
        />
        <Button icon={<CalendarOutlined />} aria-expanded={showCalendar} aria-controls={calendarId}
          onClick={() => setShowCalendar(!showCalendar)}>Календарь</Button>
      </div>
      <div className="mera-history-presets" aria-label="Быстрый выбор периода" role="group">
        {presets.map(([label, from]) => (
          <Button key={label} size="small" aria-pressed={range[0].isSame(from, 'day') && range[1].isSame(today, 'day')}
            onClick={() => onChange([from, today])}>{label}</Button>
        ))}
      </div>
      {showCalendar && (
        <div id={calendarId}>
          <DayCalendar key={range[1].format('YYYY-MM')} range={range} onChange={onChange} />
        </div>
      )}
    </div>
  );
}

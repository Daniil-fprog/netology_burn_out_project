import { useEffect, useState } from 'react';
import { Alert } from 'antd';
import { Link } from 'react-router-dom';
import dayjs from 'dayjs';
import { useDailyRange, useSurveyResponses } from '../api/queries';
import { useSession } from '../session/SessionContext';
import { usePreferences } from '../Preferences';

export default function Reminder() {
  const { user, school, teacherId } = useSession();
  const { settings } = usePreferences();
  const [now, setNow] = useState(dayjs);
  const [dismissed, setDismissed] = useState('');
  useEffect(() => {
    const timer = setInterval(() => setNow(dayjs()), 30000);
    return () => clearInterval(timer);
  }, []);
  const today = now.format('YYYY-MM-DD');
  const key = [user.id, school.id, today, settings.time].join('/');
  const enabled = dismissed !== key && now.format('HH:mm') >= (settings.time || '17:00');
  const params = { dateFrom: today, dateTo: today, teacherId };
  const daily = useDailyRange(school.id, params, { enabled });
  const surveys = useSurveyResponses(school.id, params, { enabled });
  if (!enabled || daily.isPlaceholderData || surveys.isPlaceholderData) return null;
  const logDue = daily.isSuccess && daily.data.items[0]?.actual.status !== 'completed';
  const surveyDue = surveys.isSuccess && !surveys.data.items.some((s) => s.cadence === 'daily' && s.status === 'approved');
  if (!logDue && !surveyDue) return null;
  return (
    <Alert key={key} type="info" showIcon closable onClose={() => setDismissed(key)}
      message={<>Сегодня осталось {logDue && <Link to="/my/workload">завершить день</Link>}
        {logDue && surveyDue && ' и '}{surveyDue && <Link to="/my/surveys">заполнить анкету</Link>}</>} />
  );
}

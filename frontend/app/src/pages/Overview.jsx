import dayjs from 'dayjs';
import { Link } from 'react-router-dom';
import { Alert, Button, Checkbox, Popover } from 'antd';
import { ArrowRightOutlined, SettingOutlined } from '@ant-design/icons';
import { useSession } from '../session/SessionContext';
import { usePreferences } from '../Preferences';
import { PageHead } from '../components/common';
import { useTour } from '../components/SiteTour';
import TeacherHome from './overview/TeacherHome';
import DirectorHome from './overview/DirectorHome';
import StaffHome from './overview/StaffHome';
import './overview.css';

const widgets = {
  teacher: { compare: 'Сравнение недель', records: 'Записи за неделю', calendar: 'Пропущенные дни' },
  director: { subjects: 'Предметы', help: 'Как проверить данные школы' },
  staff: { compare: 'Предыдущий период', trend: 'Динамика нагрузки', weekends: 'Работа в выходные', roster: 'Заполнение по педагогам', schools: 'Сравнение школ' },
};

function Settings({ options, hidden, save }) {
  const { stored } = usePreferences();
  const content = (
    <div className="overview-settings">
      {Object.entries(options).map(([key, label]) => (
        <Checkbox key={key} checked={!hidden.includes(key)}
          onChange={(e) => save(e.target.checked ? hidden.filter((item) => item !== key) : [...hidden, key])}>
          {label}
        </Checkbox>
      ))}
      <Button disabled={!hidden.length} onClick={() => save([])}>Показать всё</Button>
      {!stored && <Alert type="warning" message="Не удалось сохранить настройки на устройстве" />}
    </div>
  );
  return (
    <Popover title="Показывать в обзоре" content={content} trigger="click" placement="bottomRight">
      <Button icon={<SettingOutlined />}>Настроить обзор</Button>
    </Popover>
  );
}

export default function Overview() {
  const { role, user, school, schools } = useSession();
  const { settings, update } = usePreferences();
  const tour = useTour();
  const today = dayjs();
  const teacher = role === 'teacher';
  const director = role === 'director';
  const archive = teacher && school?.archived;
  const options = { ...(widgets[role] ?? widgets.staff) };
  if (schools.length < 2) delete options.schools;
  const hidden = settings.overview?.[role] ?? [];
  const show = (key) => tour?.active || !hidden.includes(key);
  const save = (value) => update({ overview: { ...settings.overview, [role]: value } });
  return (
    <div className="page overview">
      <PageHead title={teacher ? 'Мой обзор' : 'Обзор'}
        sub={today.format('dddd, D MMMM YYYY') + ' · ' + (school?.name || user.name)}
        extra={school && !archive && <Settings {...{ options, hidden, save }} />} />
      {!school ? <section className="overview-panel">
        <p>Нет доступных школ.</p>
        {role === 'system_admin' && <><Link to="/schools">Создать школу</Link> · <Link to="/settings/users">Пользователи</Link></>}
      </section> : archive ? (
        <section className="overview-panel">
          <h2>Записи за время работы в школе</h2>
          <p className="muted">Профиль в архиве. Данные доступны для чтения.</p>
          <p><Link to="/history">Анкеты и журналы нагрузки <ArrowRightOutlined /></Link></p>
          <Link to="/analytics/teachers">Аналитика <ArrowRightOutlined /></Link>
        </section>
      ) : teacher ? <TeacherHome key={school.id} today={today} show={show} />
        : director ? <DirectorHome key={school.id} show={show} />
        : <StaffHome key={school.id} today={today} show={show} />}
    </div>
  );
}

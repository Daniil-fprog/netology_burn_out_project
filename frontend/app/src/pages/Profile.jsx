import { Alert, Button, Card, Form, Switch } from 'antd';
import { Link } from 'react-router-dom';
import { LogoutOutlined } from '@ant-design/icons';
import { usePreferences } from '../Preferences';
import { useSession } from '../session/SessionContext';
import { PageHead } from '../components/common';
import TeacherGuide from '../components/TeacherGuide';

export default function Profile() {
  const { user, roleLabel, schools, logout, role } = useSession();
  const { settings, update, stored } = usePreferences();
  return (
    <div className="page profile-page">
      <PageHead title="Мой профиль" sub={roleLabel} />
      <Card title={user.name}>
        <dl className="meta-list">
          <dt>Логин</dt><dd>{user.login}</dd>
          {user.phone && <><dt>Телефон</dt><dd>{user.phone}</dd></>}
          <dt>Школы</dt><dd>{schools.map((s) => s.name).join(', ') || 'Пока нет школ'}</dd>
        </dl>
      </Card>
      <Card className="profile-settings" title="Настройки на этом устройстве">
        <Form layout="vertical">
          <Form.Item label="Тёмная тема" htmlFor="dark-mode">
            <Switch id="dark-mode" checked={Boolean(settings.dark)} onChange={(dark) => update({ dark })} />
          </Form.Item>
          {role === 'teacher' && (
            <Form.Item label="Напоминать о журнале и анкете" htmlFor="daily-reminder"
              extra="Напоминание появится в открытом приложении, если вы ещё не завершили день или не отправили анкету.">
              <Switch id="daily-reminder" checked={Boolean(settings.remind)} onChange={(remind) => update({ remind })} />
              {settings.remind && <input type="time" aria-label="Время напоминания" value={settings.time || '17:00'}
                onChange={(e) => update({ time: e.target.value })} />}
            </Form.Item>
          )}
        </Form>
        {!stored && <Alert type="warning" message="Настройки действуют до перезагрузки страницы. Браузер отключил хранилище." />}
      </Card>
      <Card title="Помощь">
        <TeacherGuide />
        <Link to="/help">Все инструкции по разделам</Link>
      </Card>
      <Button onClick={logout} icon={<LogoutOutlined />}>Выйти из аккаунта</Button>
    </div>
  );
}

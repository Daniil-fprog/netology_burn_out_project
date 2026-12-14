import { useEffect, useState } from 'react';
import { Button, Result } from 'antd';
import { ClockCircleOutlined } from '@ant-design/icons';
import { useSession } from '../session/SessionContext';

export default function PendingAccess() {
  const { user, refresh, logout } = useSession();
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    const timer = setInterval(check, 30000);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [refresh]);
  return (
    <div className="login-wrap">
      <Result
        icon={<ClockCircleOutlined style={{ color: '#1F7A6D' }} />}
        title="Ожидаем доступ к школе"
        subTitle={(
          <>
            Аккаунт <b>{user.login}</b> создан. Передайте логин администратору школы, чтобы он назначил вам роль.
            <br />Страница проверяет доступ каждые 30 секунд.
          </>
        )}
        extra={[
          <Button key="r" type="primary" loading={checking} onClick={async () => { setChecking(true); await refresh(); setChecking(false); }}>Обновить</Button>,
          <Button key="o" onClick={logout}>Выйти</Button>,
        ]}
      />
    </div>
  );
}

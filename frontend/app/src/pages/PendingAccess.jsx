import { useState } from 'react';
import { Button, Result } from 'antd';
import { ClockCircleOutlined } from '@ant-design/icons';
import { useSession } from '../session/SessionContext';

export default function PendingAccess() {
  const { user, refresh, logout } = useSession();
  const [checking, setChecking] = useState(false);
  return (
    <div className="login-wrap">
      <Result
        icon={<ClockCircleOutlined style={{ color: '#1F7A6D' }} />}
        title="Ожидаем доступ"
        subTitle={(
          <>
            Аккаунт <b>{user.login}</b> создан. Администратор ещё не добавил вас в школу —
            как только добавит, здесь появятся разделы.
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

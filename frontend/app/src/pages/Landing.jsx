import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Button, Form, Input, Segmented } from 'antd';
import { CheckOutlined } from '@ant-design/icons';
import { useSession } from '../session/SessionContext';
import { API_MODE } from '../api/http';

const POINTS = [
  ['Фактическое время по видам работ', 'Уроки, проверка, документы, замены — в школе и дома.'],
  ['Короткие анкеты о самочувствии', 'Ежедневная на 2 минуты, еженедельная и ежемесячная.'],
  ['Личное остаётся личным', 'Тексты видит только автор, руководство — обобщённые цифры.'],
];

function LoginForm() {
  const { login } = useSession();
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);

  const submit = async ({ login: name, password }) => {
    setError(null);
    setPending(true);
    try {
      await login(name.trim(), password);
    } catch (e) {
      setError(e.status === 401 ? 'Неверный логин или пароль' : e.message);
      setPending(false);
    }
  };

  return (
    <Form layout="vertical" onFinish={submit} requiredMark={false} disabled={pending}>
      {API_MODE === 'mock' && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="Режим заглушек"
          description="Логины: teacher, director, head, group_head, admin, newbie. Пароль: demo"
        />
      )}
      {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} />}
      <Form.Item name="login" label="Логин" rules={[{ required: true, whitespace: true, message: 'Введите логин' }]}>
        <Input autoComplete="username" autoFocus />
      </Form.Item>
      <Form.Item name="password" label="Пароль" rules={[{ required: true, message: 'Введите пароль' }]}>
        <Input.Password autoComplete="current-password" />
      </Form.Item>
      <Button type="primary" htmlType="submit" size="large" block loading={pending}>Войти</Button>
    </Form>
  );
}

function RegisterForm() {
  const { register } = useSession();
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);

  const submit = async (v) => {
    setError(null);
    setPending(true);
    try {
      await register({ name: v.name.trim(), login: v.login.trim(), password: v.password, phone: v.phone?.trim() || null });
    } catch (e) {
      setError(e.status === 400 ? 'Такой логин уже занят' : e.message);
      setPending(false);
    }
  };

  return (
    <Form layout="vertical" onFinish={submit} requiredMark={false} disabled={pending}>
      {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} />}
      <Form.Item name="name" label="Имя и фамилия" rules={[{ required: true, whitespace: true, message: 'Как вас зовут' }]}>
        <Input autoComplete="name" maxLength={255} />
      </Form.Item>
      <Form.Item name="login" label="Логин" rules={[{ required: true, whitespace: true, message: 'Придумайте логин' }]}>
        <Input autoComplete="username" maxLength={64} />
      </Form.Item>
      <Form.Item name="password" label="Пароль" rules={[{ required: true, message: 'Придумайте пароль' }, { min: 6, message: 'Не короче 6 символов' }]}>
        <Input.Password autoComplete="new-password" />
      </Form.Item>
      <Form.Item name="phone" label={<span>Телефон <span className="muted" style={{ fontSize: 12 }}>необязательно</span></span>}>
        <Input type="tel" autoComplete="tel" placeholder="+7" maxLength={32} />
      </Form.Item>
      <Button type="primary" htmlType="submit" size="large" block loading={pending}>Создать аккаунт</Button>
      <div className="muted" style={{ fontSize: 13, lineHeight: 1.45, marginTop: 12 }}>
        После регистрации администратор привяжет аккаунт к школе и выдаст роль.
      </div>
    </Form>
  );
}

export default function Landing({ tab = 'login' }) {
  const navigate = useNavigate();
  return (
    <div className="landing">
      <header className="landing-head">
        <div className="landing-brand">
          <div className="brand-mark">Н</div>
          <span>Нагрузка учителей</span>
        </div>
        {tab === 'register' && <Button type="link" onClick={() => navigate('/login')}>Войти</Button>}
      </header>
      <main className="landing-main">
        <section className="landing-text">
          <h1>Видно, сколько на самом деле работает учитель</h1>
          <p>
            Учитель за пару минут в день отмечает, чем был занят и как себя чувствует.
            Руководитель видит фактическую нагрузку и динамику самочувствия, без личных текстов.
          </p>
          <ul className="landing-points">
            {POINTS.map(([t, d]) => (
              <li key={t}>
                <span className="landing-check"><CheckOutlined aria-hidden /></span>
                <div><div style={{ fontWeight: 600 }}>{t}</div><div className="muted">{d}</div></div>
              </li>
            ))}
          </ul>
        </section>
        <section className="landing-card" aria-label={tab === 'login' ? 'Вход' : 'Регистрация'}>
          <Segmented
            block
            value={tab}
            onChange={(v) => navigate(v === 'login' ? '/login' : '/register')}
            options={[{ value: 'login', label: 'Вход' }, { value: 'register', label: 'Регистрация' }]}
            style={{ marginBottom: 20 }}
          />
          {tab === 'login' ? <LoginForm key="l" /> : <RegisterForm key="r" />}
        </section>
      </main>
    </div>
  );
}

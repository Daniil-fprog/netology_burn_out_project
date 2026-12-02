import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Button, Form, Input } from 'antd';
import { useSession } from '../session/SessionContext';
import { API_MODE } from '../api/http';
import { APP_NAME } from '../brand';

const WEEK = [['Пн', 52, 18, 3], ['Вт', 56, 12, 3], ['Ср', 48, 26, 4], ['Чт', 58, 10, 3], ['Пт', 50, 30, 4], ['Сб', 0, 22, 2], ['Вс', 0, 0, 1]];
const TINT = ['#D5EBE7', '#A6D3CB', '#6DB3A7', '#2B8272', '#145A50'];
const TINT_FG = ['#145A50', '#145A50', '#0E3F38', '#FFFFFF', '#FFFFFF'];
const STEPS = ['Вы создаёте аккаунт', 'Администратор добавляет вас в школу и выдаёт роль', 'Вы входите и заполняете нагрузку и анкеты'];

function Brand() {
  return (
    <div className="auth-brand">
      <span className="auth-brand-mark">{APP_NAME[0]}</span>
      <span>{APP_NAME}</span>
    </div>
  );
}

function WeekPicture() {
  return (
    <div className="auth-week" aria-hidden="true">
      <div className="auth-week-head">
        <span>Неделя учителя</span>
        <b>47,5 ч</b>
      </div>
      <div className="auth-week-bars">
        {WEEK.map(([d, school, home]) => (
          <div key={d}>
            <span style={{ height: `${home}%`, background: '#F0BE8C', borderRadius: school ? '4px 4px 0 0' : 4 }} />
            <span style={{ height: `${school}%`, background: '#D9822B', borderRadius: '0 0 4px 4px' }} />
          </div>
        ))}
      </div>
      <div className="auth-week-row auth-week-days">{WEEK.map(([d]) => <span key={d}>{d}</span>)}</div>
      <div className="auth-week-row">
        {WEEK.map(([d, , , s]) => <span key={d} className="auth-week-score" style={{ background: TINT[s - 1], color: TINT_FG[s - 1] }}>{s}</span>)}
      </div>
      <div className="auth-week-legend">
        <span><i style={{ background: '#D9822B' }} />в школе</span>
        <span><i style={{ background: '#F0BE8C' }} />дома</span>
        <span><i style={{ background: '#2B8272' }} />усталость 1–5</span>
      </div>
    </div>
  );
}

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
    <Form layout="vertical" onFinish={submit} requiredMark={false} disabled={pending} className="auth-form">
      <div className="auth-form-head">
        <h1>Вход</h1>
        <span>Нет аккаунта? <Link to="/register">Зарегистрироваться</Link></span>
      </div>
      {error && <Alert type="error" showIcon message={error} />}
      <Form.Item name="login" label="Логин" rules={[{ required: true, whitespace: true, message: 'Введите логин' }]}>
        <Input size="large" autoComplete="username" autoFocus />
      </Form.Item>
      <Form.Item name="password" label="Пароль" rules={[{ required: true, message: 'Введите пароль' }]}>
        <Input.Password size="large" autoComplete="current-password" />
      </Form.Item>
      <Button type="primary" htmlType="submit" size="large" block loading={pending} className="auth-submit">Войти</Button>
      <span className="auth-muted">Забыли пароль? Его сбрасывает администратор школы.</span>
      {API_MODE === 'mock' && (
        <span className="auth-demo">Режим заглушек · логины teacher, director, head, group_head, admin, newbie · пароль demo</span>
      )}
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
    <Form layout="vertical" onFinish={submit} requiredMark={false} disabled={pending} className="auth-form">
      <div className="auth-form-head">
        <h1>Регистрация</h1>
        <span>Уже есть аккаунт? <Link to="/login">Войти</Link></span>
      </div>
      {error && <Alert type="error" showIcon message={error} />}
      <Form.Item name="name" label="Имя и фамилия" rules={[{ required: true, whitespace: true, message: 'Как вас зовут' }]}>
        <Input size="large" autoComplete="name" maxLength={255} autoFocus />
      </Form.Item>
      <Form.Item name="login" label="Логин" extra="Его вы будете вводить при входе" rules={[{ required: true, whitespace: true, message: 'Придумайте логин' }]}>
        <Input size="large" autoComplete="username" maxLength={64} />
      </Form.Item>
      <Form.Item name="password" label="Пароль" rules={[{ required: true, message: 'Придумайте пароль' }, { min: 6, message: 'Не короче 6 символов' }]}>
        <Input.Password size="large" autoComplete="new-password" />
      </Form.Item>
      <Form.Item name="phone" label={<span>Телефон <span className="auth-muted">· необязательно</span></span>}>
        <Input size="large" type="tel" autoComplete="tel" placeholder="+7" maxLength={32} />
      </Form.Item>
      <Button type="primary" htmlType="submit" size="large" block loading={pending} className="auth-submit">Создать аккаунт</Button>
      <div className="auth-steps">
        <b>Что будет дальше</b>
        {STEPS.map((s, i) => (
          <div key={s} className="auth-step">
            <span className={i === 0 ? 'auth-step-n auth-step-n--on' : 'auth-step-n'}>{i + 1}</span>
            <span>{s}</span>
          </div>
        ))}
      </div>
    </Form>
  );
}

export default function Landing({ tab = 'login' }) {
  const isLogin = tab === 'login';
  return (
    <div className="auth">
      <section className="auth-field">
        <div className="auth-field-top">
          <Brand />
          <Link to={isLogin ? '/register' : '/login'} className="auth-field-link">{isLogin ? 'Регистрация' : 'Войти'}</Link>
        </div>
        <div className="auth-pitch">
          <h2>Видно, сколько на самом деле работает учитель</h2>
          <p>Пара минут в день: чем был занят и как себя чувствуешь. Руководитель видит фактические часы и динамику самочувствия, но не ваши тексты.</p>
        </div>
        <WeekPicture />
        <div className="auth-points">
          <span>Факт по видам работ</span>
          <span>Анкеты за 2 минуты</span>
          <span>Тексты видите только вы</span>
        </div>
      </section>
      <main className="auth-main">
        {isLogin ? <LoginForm key="l" /> : <RegisterForm key="r" />}
      </main>
    </div>
  );
}

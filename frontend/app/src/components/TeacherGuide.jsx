import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, InputNumber, Modal, Segmented } from 'antd';
import { ReadOutlined } from '@ant-design/icons';
import { usePreferences } from '../Preferences';
import { useSession } from '../session/SessionContext';
import { useTour } from './SiteTour';
import { displayDuration, lessonTime, readDuration, sumHours } from '../pages/workload/journal';

function Practice({ onClose }) {
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [count, setCount] = useState(5);
  const [minutes, setMinutes] = useState(45);
  const [home, setHome] = useState(30);
  const school = readDuration(lessonTime(count, minutes));
  const total = sumHours([school ?? 0, home / 60]);
  const steps = [
    {
      title: 'Выберите день и добавьте работу',
      text: 'В «Моей нагрузке» выберите дату и вид дня. На телефоне нажмите на вид дня под календарём. Для уроков выберите «Проведение уроков». Попробуйте изменить количество или длительность.',
      example: (
        <>
          <div className="guide-inputs">
            <label>Уроков<InputNumber min={1} max={24} precision={0} value={count} onChange={setCount} /></label>
            <span>×</span>
            <label>Минут в уроке<InputNumber min={1} max={90} precision={0} value={minutes} onChange={setMinutes} /></label>
          </div>
          <b>В школе · {school ? displayDuration(school) : 'Проверьте время'}</b>
        </>
      ),
    },
    {
      title: 'Добавьте работу дома',
      text: 'Для каждого занятия укажите место и время. Например, после уроков вы проверяли тетради дома. Выберите, сколько времени это заняло.',
      example: (
        <>
          <span>Проверка работ · Дом</span>
          <Segmented block aria-label="Сколько минут заняла проверка" value={home} onChange={setHome}
            options={[15, 30, 45].map((value) => ({ value, label: value + ' мин' }))} />
          <b>Всего за день · {displayDuration(total)}</b>
        </>
      ),
    },
    {
      title: 'Сохраните день и откройте анкеты',
      text: 'Если планируете продолжить позже, нажмите «Сохранить черновик». Когда всё внесено, выберите «Завершить день». Даже после этого запись можно изменить.',
      example: (
        <>
          <b>Итого · {displayDuration(total)}</b>
          <span>В школе {displayDuration(school)} · Дома {displayDuration(home / 60)}</span>
          <span>В разделе «Анкеты» отметьте своё самочувствие. В «Аналитике» можно сравнить его с нагрузкой.</span>
        </>
      ),
    },
  ];
  const current = steps[step];
  return (
    <Modal open onCancel={onClose} title={`Пример заполнения · ${step + 1} из ${steps.length}`} footer={null}>
      <div aria-live="polite">
        <h3>{current.title}</h3>
        <p>{current.text}</p>
      </div>
      <div className="guide-example">{current.example}</div>
      <p className="muted">Учебный пример не попадёт в ваш журнал.</p>
      <div className="guide-actions">
        <Button onClick={step ? () => setStep(step - 1) : onClose}>{step ? 'Назад' : 'Пропустить'}</Button>
        {step < steps.length - 1
          ? <Button type="primary" disabled={!school || total > 24} onClick={() => setStep(step + 1)}>Далее</Button>
          : <Button type="primary" onClick={() => { onClose(); navigate('/my/workload'); }}>Открыть журнал</Button>}
      </div>
    </Modal>
  );
}

export default function TeacherGuide({ welcome = false }) {
  const { role, school } = useSession();
  const canPractice = role === 'teacher' && !school?.archived;
  const { settings, update } = usePreferences();
  const tour = useTour();
  const [open, setOpen] = useState(false);
  const dismiss = () => {
    setOpen(false);
    if (welcome) update({ guideSeen: true, tourPaused: null });
  };
  if (welcome && (tour?.active || (settings.guideSeen && !tour?.resume))) return null;
  const paused = tour?.resume;
  return (
    <section className={welcome ? 'guide-welcome' : undefined}>
      {welcome && <div>
        <h2>{paused ? 'Продолжить экскурсию?' : 'Добро пожаловать в Меру!'}</h2>
        <p>{paused ? `Вы остановились на шаге ${paused.index + 1}. Вернуться к нему можно и из профиля.` : 'Знакомство с журналом и анкетами займёт 5 шагов. Полная экскурсия покажет все разделы.'}</p>
      </div>}
      <div className="guide-actions">
        {paused && <Button type="primary" onClick={() => tour.start(paused.mode, paused.index)}>Продолжить экскурсию</Button>}
        {tour && (!welcome || !paused) && <>
          <Button type={paused ? 'default' : 'primary'} onClick={() => tour.start('quick')}>Быстрый старт</Button>
          <Button onClick={() => tour.start('full')}>Полная экскурсия</Button>
        </>}
        {!welcome && canPractice && <Button icon={<ReadOutlined />} onClick={() => setOpen(true)}>Учебный пример</Button>}
        {welcome && <Button type="text" onClick={dismiss}>Пропустить</Button>}
      </div>
      {open && <Practice onClose={dismiss} />}
    </section>
  );
}

import { useState } from 'react';
import { Link } from 'react-router-dom';
import dayjs from 'dayjs';
import { Alert, Button, DatePicker, Modal, Skeleton } from 'antd';
import {
  ArrowRightOutlined, BankOutlined, ClockCircleOutlined, CopyOutlined, EditOutlined,
  EnvironmentOutlined, HomeOutlined, MessageOutlined,
} from '@ant-design/icons';
import { useSurveyResponses } from '../../api/queries';
import { workloadApi } from '../../api/endpoints';
import { breakdown } from './breakdown';
import { displayDuration, readDuration } from './journal';
import './daySummary.css';

const locations = {
  school: ['В школе', <BankOutlined />],
  home: ['Дома', <HomeOutlined />],
  other: ['В другом месте', <EnvironmentOutlined />],
};

function TimeSplit({ parts }) {
  const stops = parts.map(({ color, start, end }) => `${color} ${start}% ${end}%`);
  return (
    <section className="day-block">
      <h2>Распределение времени</h2>
      <div className="time-split">
        <div className="time-ring" aria-hidden style={{ background: `conic-gradient(${stops.join(',')})` }} />
        <ul>{parts.map((part) => (
          <li key={part.id}>
            <i className="work-dot" style={{ background: part.color }} />
            <span>{part.name}</span><b>{part.percent}</b>
          </li>
        ))}</ul>
      </div>
    </section>
  );
}

export function DaySurvey({ schoolId, teacherId, date, today }) {
  const q = useSurveyResponses(schoolId, { teacherId, dateFrom: date, dateTo: date, surveyCode: 'daily_checkin' });
  const item = q.data?.items.find((r) => r.assessment_date === date && r.cadence === 'daily' && r.status === 'approved');
  const draft = q.data?.items.some((r) => r.status === 'draft');
  const scores = [['fatigue_score', 'Усталость'], ['stress_score', 'Стресс'], ['workload_perception', 'Нагрузка']];
  return (
    <section className="day-block day-wellbeing">
      <div className="day-block-head">
        <h2>Самочувствие</h2>
        <span>{dayjs(date).format('D MMMM')}</span>
      </div>
      {q.isError || q.isPaused ? <Alert type="warning" message="Анкета недоступна" action={<Button onClick={() => q.refetch()}>Повторить</Button>} />
        : q.isPending || q.isPlaceholderData ? <Skeleton active title={false} paragraph={{ rows: 2 }} />
        : item ? <>
          <div className="day-scores">{scores.map(([key, title]) => (
            <div key={key}><span>{title}</span><b>{item.answers?.[key] == null ? '—' : item.answers[key] + ' из 5'}</b></div>
          ))}</div>
          <Link to={'/history/' + item.id}>Посмотреть ответы <ArrowRightOutlined /></Link>
        </> : <>
          <p>{draft ? 'Анкета осталась в черновике.' : 'За этот день нет заполненной анкеты.'}</p>
          {date === today && <Link to="/my/surveys">{draft ? 'Продолжить анкету' : 'Заполнить анкету'} <ArrowRightOutlined /></Link>}
        </>}
    </section>
  );
}

function CopyToDay({ date, today, startedOn, schoolId, teacherId, onCopy, occupied, close }) {
  const [target, setTarget] = useState(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const copy = async () => {
    if (!target || pending) return;
    setPending(true);
    try {
      const result = await workloadApi.daily(schoolId, { teacherId, dateFrom: target, dateTo: target });
      if (result.total || occupied(target)) {
        setError('За этот день уже есть запись или черновик. Выберите свободную дату.');
        return;
      }
      onCopy(target);
    } catch {
      setError('Не удалось проверить дату. Попробуйте ещё раз.');
    } finally {
      setPending(false);
    }
  };
  return (
    <Modal open title="Скопировать этот день" onCancel={close} onOk={copy} okText="Создать черновик" cancelText="Отмена"
      confirmLoading={pending} okButtonProps={{ disabled: !target || pending }} closable={!pending} maskClosable={!pending}
      keyboard={!pending} cancelButtonProps={{ disabled: pending }}>
      <div className="journal-dialog">
        <p>В свободный день перенесутся работы за {dayjs(date).format('D MMMM YYYY')} и комментарии к ним. Общая заметка и анкета останутся здесь.</p>
        <label className="journal-field">Куда скопировать
          <DatePicker aria-label="Куда скопировать" inputReadOnly disabled={pending} format="D MMMM YYYY"
            value={target ? dayjs(target) : null} onChange={(value) => { setError(''); setTarget(value?.format('YYYY-MM-DD')); }}
            disabledDate={(value) => {
              const day = value.format('YYYY-MM-DD');
              return day === date || day > today || (startedOn && day < startedOn);
            }} />
        </label>
        {error && <Alert type="warning" showIcon message={error} />}
        <p className="muted">Проверьте черновик в этой вкладке и сохраните его в журнале.</p>
      </div>
    </Modal>
  );
}

export default function DaySummary({ dayType, rows, dayComment, totals, workTypes, onEdit, onCopy, occupied, ...scope }) {
  const [copying, setCopying] = useState(false);
  const parts = breakdown(rows, workTypes);
  const canCopy = rows.length > 0 && rows.every((r) => workTypes.some((type) => type.id === r.workTypeId && type.is_active));
  const metrics = [['Всего за день', <ClockCircleOutlined />, totals.all], ...Object.entries(locations)
    .filter(([key]) => key !== 'other' || totals.other)
    .map(([key, [label, icon]]) => [label, icon, totals[key]])];
  return (
    <>
      <div className="day-summary-head">
        <div><h2>{dayjs(scope.date).format('dddd, D MMMM')}</h2><span>{dayType}</span><b>Завершён</b></div>
        <div>
          {canCopy && <Button icon={<CopyOutlined />} onClick={() => setCopying(true)}>Скопировать этот день</Button>}
          <Button type="primary" icon={<EditOutlined />} onClick={() => onEdit(false)}>Изменить день</Button>
        </div>
      </div>
      <div className="day-metrics">
        {metrics.map(([name, icon, hours]) => <div key={name}>{icon}<span>{name}</span><strong>{displayDuration(hours)}</strong></div>)}
      </div>
      <div className="day-columns">
        <div>
          <section className="day-block day-activities">
            <h2>Работы за день</h2>
            {!rows.length ? <p>В этот день работ не было.</p> : <ul>{rows.map((row) => {
              const part = parts.find((item) => item.id === row.workTypeId);
              const [place, icon] = locations[row.place] ?? locations.other;
              return (
                <li key={row.key}>
                  <i className="work-dot" style={{ background: part?.color }} />
                  <div><b>{part?.name ?? 'Архивная работа'}</b><span>{icon} {place}</span>
                    {row.comment && <p>{row.comment}</p>}</div>
                  <strong>{displayDuration(readDuration(row))}</strong>
                </li>
              );
            })}</ul>}
          </section>
          <section className="day-block day-comment">
            <h2><MessageOutlined /> Комментарий к дню</h2>
            {dayComment ? <p>{dayComment}</p> : <Button type="link" onClick={() => onEdit(true)}>Добавить комментарий</Button>}
          </section>
        </div>
        <div>
          {parts.length > 0 && <TimeSplit parts={parts} />}
          <DaySurvey {...scope} />
        </div>
      </div>
      {copying && <CopyToDay {...scope} onCopy={onCopy} occupied={occupied} close={() => setCopying(false)} />}
    </>
  );
}

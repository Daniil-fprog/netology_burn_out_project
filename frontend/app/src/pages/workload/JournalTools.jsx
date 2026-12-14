import { useEffect, useRef, useState } from 'react';
import dayjs from 'dayjs';
import { Alert, Button, DatePicker, Input, InputNumber, Modal, Radio, Spin } from 'antd';
import { AudioOutlined, CalendarOutlined, CopyOutlined, DeleteOutlined, EditOutlined, RightOutlined, StarOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { useDailyRange } from '../../api/queries';
import { workloadApi } from '../../api/endpoints';
import { displayDuration, parseWorkPhrases, PLACES, sumHours } from './journal';
import { startDictation } from './dictation';
import { lastFilledDay, WEEKDAYS } from './schedule';
import RepeatWeek from './RepeatWeek';

const titles = { copy: 'Скопировать день', templates: 'Шаблоны работ', phrase: 'Ввести текстом', repeat: 'Повторить прошлую неделю' };
const tools = [
  ['copy', CopyOutlined, 'Повторите работы за другую дату вместе с комментариями к ним.'],
  ['templates', StarOutlined, 'Привяжите шаблон к дням недели или выберите готовый.'],
  ['repeat', CalendarOutlined, 'Перенесите расписание в свободные дни выбранной недели.'],
  ['phrase', EditOutlined, 'Напишите, чем занимались и сколько времени это заняло.'],
];

export function QuickFill({ onPick, onClose }) {
  return (
    <Modal open title="Быстрое заполнение" transitionName="" footer={null} onCancel={onClose}>
      <div className="quick-fill-options">
        {tools.map(([key, Icon, hint]) => (
          <button key={key} type="button" onClick={() => onPick(key)}>
            <Icon aria-hidden />
            <span><b>{titles[key]}</b><small>{hint}</small></span>
            <RightOutlined aria-hidden />
          </button>
        ))}
      </div>
      <p className="journal-muted">Перед добавлением вы увидите список работ и итоговое время. Чтобы сохранить запись, вернитесь в журнал и сохраните черновик или завершите день.</p>
    </Modal>
  );
}
const toPreviewRows = (log) => log.actual.entries.map((entry) => ({
  workTypeId: entry.work_type_id, hours: entry.duration_hours, place: entry.location, comment: entry.comment ?? '',
}));

function CopyDay({ date, today, schoolId, teacherId, startedOn, onPreview }) {
  const [source, setSource] = useState(null);
  const dateFrom = startedOn ?? '0001-01-01';
  const dateTo = dayjs(date).subtract(1, 'day').format('YYYY-MM-DD');
  const previous = useQuery({
    queryKey: ['schools', schoolId, 'last-filled', { teacherId, dateFrom, dateTo }],
    enabled: !source && dateFrom <= dateTo,
    queryFn: ({ signal }) => lastFilledDay((page) => workloadApi.daily(schoolId, {
      dateFrom, dateTo, teacherId, page, pageSize: 20, sort: 'date_desc',
    }, { signal })),
  });
  const chosen = useDailyRange(schoolId, { dateFrom: source, dateTo: source, teacherId });
  const dayQuery = source ? chosen : previous;
  const day = source ? !chosen.isPlaceholderData && chosen.data?.items.find((item) => item.work_date === source) : previous.data;
  const displayedDate = source ?? day?.work_date;
  const hasRows = Boolean(day?.actual?.entries?.length);
  return (
    <>
      <label className="journal-field">
        {source || !day ? 'День, из которого копируем' : 'Последний день с работами'}
        <DatePicker value={displayedDate ? dayjs(displayedDate) : null} format="D MMMM YYYY" inputReadOnly allowClear={false}
          disabledDate={(value) => {
            const candidate = value.format('YYYY-MM-DD');
            return candidate > today || candidate === date || candidate < dateFrom;
          }}
          onChange={(value) => value && setSource(value.format('YYYY-MM-DD'))} />
      </label>
      {dayQuery.isFetching && <Spin size="small" />}
      {dayQuery.isError && <Alert type="error" showIcon message="Не удалось загрузить день" action={<Button onClick={() => dayQuery.refetch()}>Повторить</Button>} />}
      {!dayQuery.isFetching && !dayQuery.isError && !hasRows && <p>{source ? 'За выбранный день нет работ.' : 'Раньше вы не записывали работы. Можно выбрать другую дату.'}</p>}
      <p>Скопируем работы и комментарии к ним. Вид дня, общая заметка и статус останутся прежними. Исходный день не изменится.</p>
      <Button type="primary" disabled={!hasRows || dayQuery.isFetching || dayQuery.isError} onClick={() => onPreview(toPreviewRows(day))}>
        Предпросмотр
      </Button>
    </>
  );
}

function WeekdayPicker({ value = [], onChange, label }) {
  return (
    <div role="group" className="journal-weekdays" aria-label={label}>
      {WEEKDAYS.map((day, index) => {
        const id = index + 1;
        const selected = value.includes(id);
        return <Button size="small" key={id} type={selected ? 'primary' : 'default'} aria-pressed={selected}
          onClick={() => onChange(selected ? value.filter((item) => item !== id) : [...value, id])}>{day}</Button>;
      })}
    </div>
  );
}

function Templates({ templates, templateIssue, onAdd, onRemove, onSchedule, onPreview }) {
  const [name, setName] = useState('');
  const [weekdays, setWeekdays] = useState([]);
  const [removing, setRemoving] = useState(null);
  return (
    <>
      <p>Шаблон запоминает время и место работы без комментариев. Выберите дни недели, чтобы видеть подсказку при заполнении. Шаблоны доступны только в этом браузере для вашей школы и учётной записи.</p>
      {!templates.length && <p className="journal-muted">{templateIssue ? 'Добавьте работы и укажите длительность в журнале.' : 'Назовите шаблон, например «Обычный вторник».'}</p>}
      {templates.length > 0 && (
        <ul className="journal-tool-list">
          {templates.map((template) => (
            <li key={template.id}>
              {removing === template.id ? (
                <>
                  <span>Удалить «{template.name}»?</span>
                  <Button onClick={() => setRemoving(null)}>Отмена</Button>
                  <Button danger onClick={() => { onRemove(template.id); setRemoving(null); }}>Удалить</Button>
                </>
              ) : (
                <>
                  <Button type="link" onClick={() => onPreview(template.rows)}>{template.name}</Button>
                  <Button type="text" icon={<DeleteOutlined />} aria-label={`Удалить шаблон ${template.name}`} onClick={() => setRemoving(template.id)} />
                  <WeekdayPicker label={`Предлагать шаблон «${template.name}»`} value={template.weekdays ?? []} onChange={(days) => onSchedule(template.id, days)} />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <label className="journal-field">
        Название нового шаблона
        <Input value={name} placeholder="Обычный вторник" maxLength={60} onChange={(event) => setName(event.target.value)} disabled={Boolean(templateIssue)} />
      </label>
      {!templateIssue && <WeekdayPicker label="Дни недели для нового шаблона" value={weekdays} onChange={setWeekdays} />}
      {templateIssue && <p className="journal-muted">{templateIssue}</p>}
      <Button disabled={Boolean(templateIssue) || !name.trim()} onClick={() => { onAdd(name.trim(), weekdays); setName(''); setWeekdays([]); }}>
        Сохранить текущие работы как шаблон
      </Button>
    </>
  );
}

function Phrase({ workTypes, onPreview }) {
  const [text, setText] = useState('');
  const [minutes, setMinutes] = useState(null);
  const parsed = parseWorkPhrases(text, workTypes, minutes);
  const needsMinutes = parsed.some((item) => item.needsLessonMinutes);
  const [consent, setConsent] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');
  const cancelDictation = useRef(null);
  const microphoneBlocked = document.featurePolicy?.allowsFeature('microphone') === false;
  const SpeechRecognition = microphoneBlocked ? null : window.SpeechRecognition ?? window.webkitSpeechRecognition;

  const stop = () => {
    cancelDictation.current?.();
    cancelDictation.current = null;
  };
  useEffect(() => stop, []);

  const start = () => {
    setConsent(false);
    setError('');
    setListening(true);
    try {
      cancelDictation.current = startDictation(SpeechRecognition, {
        onText: (spoken) => setText((previous) => [previous.trim(), spoken].filter(Boolean).join('\n').slice(0, 1500)),
        onError: (code) => {
          if (code === 'audio-capture') setError('Микрофон недоступен. Можно ввести фразу вручную.');
          else if (['not-allowed', 'service-not-allowed'].includes(code)) setError('Браузер не разрешил диктовку. Можно ввести фразу вручную.');
          else if (code !== 'aborted') setError('Диктовка не распознала фразу. Попробуйте ещё раз или введите текст.');
          setListening(false);
        },
        onEnd: () => setListening(false),
      });
    } catch {
      cancelDictation.current = null;
      setListening(false);
      setError('Диктовка недоступна. Можно ввести фразу вручную.');
    }
  };

  return (
    <>
      <label className="journal-field">
        Фраза о работе
        <Input.TextArea value={text} maxLength={1500} onChange={(event) => setText(event.target.value)} autoSize={{ minRows: 3, maxRows: 6 }}
          placeholder={'5 уроков по 45 минут\nПроверяла работы дома 30 минут'} />
      </label>
      <p className="journal-muted">Пишите по одной работе в строке. Для работы дома добавьте слово «дома». Проверьте время и место в предпросмотре.</p>
      <div className="journal-examples" role="group" aria-label="Добавить пример фразы">
        {['5 уроков по 45 минут', 'Проверяла работы дома 30 минут', 'Час готовилась к урокам'].map((example) =>
          <Button key={example} disabled={listening || text.length + example.length + 1 > 1500}
            onClick={() => setText((value) => [value.trim(), example].filter(Boolean).join('\n'))}>{example}</Button>)}
      </div>
      {(needsMinutes || minutes != null) && (
        <label className="journal-field">
          Сколько минут длится урок, если время не указано?
          <InputNumber min={1} max={1440} precision={0} value={minutes} onChange={setMinutes} placeholder="45" />
        </label>
      )}
      {!SpeechRecognition && <p className="journal-muted">{microphoneBlocked
        ? 'На этом сайте доступ к микрофону отключён. Введите фразу вручную.'
        : 'Этот браузер не поддерживает диктовку.'}</p>}
      {SpeechRecognition && !consent && !listening && <Button icon={<AudioOutlined />} onClick={() => setConsent(true)}>Диктовать</Button>}
      {consent && (
        <Alert type="warning" showIcon message="Диктовка использует сервис распознавания браузера"
          description={(
            <div className="journal-consent">
              <p>Браузер может передать аудио своему поставщику распознавания. Доступ к микрофону запрашивается после вашего подтверждения.</p>
              <Button onClick={() => setConsent(false)}>Отмена</Button>
              <Button type="primary" onClick={start}>Разрешить и начать</Button>
            </div>
          )} />
      )}
      {listening && <Button onClick={() => { stop(); setListening(false); }}>Отменить диктовку</Button>}
      {error && <Alert type="warning" showIcon message={error} />}
      <Button type="primary" disabled={!parsed.length || listening || needsMinutes} onClick={() => onPreview(parsed)}>
        Предпросмотр
      </Button>
    </>
  );
}

function Preview({ entries, existingRows, existingHours, existingInvalid, workTypes, onAccept, onBack }) {
  const [mode, setMode] = useState('append');
  const types = new Map(workTypes.map((type) => [type.id, type]));
  const items = entries.map((entry) => {
    const type = types.get(entry.workTypeId);
    return { ...entry, type, issue: entry.error ?? (!type?.is_active ? 'Вид работы недоступен и будет пропущен' : null) };
  });
  const available = items.filter((item) => !item.issue);
  const total = sumHours([mode === 'append' ? existingHours : 0, ...available.map((item) => item.hours)]);
  const unknownTotal = mode === 'append' && existingInvalid;
  return (
    <>
      <ul className="journal-tool-list">
        {items.map((item, index) => (
          <li key={index}>
            <div>
              <strong>{item.type?.name ?? item.fragment ?? 'Недоступный вид работы'}</strong>
              {item.issue ? <div className="journal-muted">{item.issue}</div> : (
                <>
                  <div className="journal-muted">{PLACES.find((place) => place.value === item.place)?.label}</div>
                  {item.comment && <div className="journal-muted">{item.comment}</div>}
                  {item.type.requires_comment && !item.comment && <div className="journal-muted">После добавления нужен комментарий</div>}
                </>
              )}
            </div>
            {item.hours != null && <b className="journal-time">{displayDuration(item.hours)}</b>}
          </li>
        ))}
      </ul>
      {existingRows > 0 && (
        <Radio.Group value={mode} onChange={(event) => setMode(event.target.value)}>
          <Radio value="append">Добавить к работам дня</Radio>
          <Radio value="replace">Заменить работы дня</Radio>
        </Radio.Group>
      )}
      {unknownTotal && <Alert type="warning" showIcon message="Проверьте вид и длительность уже добавленных работ" />}
      {mode === 'replace' && <Alert type="warning" showIcon message="Текущие работы и комментарии к ним будут заменены." />}
      {available.length !== items.length && <Alert type="warning" showIcon message="Строки с ошибками не будут добавлены. Нажмите «Назад», чтобы исправить их." />}
      {!unknownTotal && (total > 24 ? <Alert type="warning" showIcon message="Сумма работ дня превысит 24 часа" /> : <p>Сумма работ дня <b className="journal-time">{displayDuration(total)}</b></p>)}
      <div className="journal-dialog-actions">
        <Button onClick={onBack}>Назад</Button>
        <Button type="primary" disabled={!available.length || total > 24 || unknownTotal} onClick={() => onAccept(available, mode)}>
          {mode === 'replace' ? 'Заменить работы' : 'Добавить работы'}
        </Button>
      </div>
    </>
  );
}

export default function JournalTools({ kind, initialRows, onClose, existingRows, existingHours, existingInvalid, workTypes, onApply, ...props }) {
  const [preview, setPreview] = useState(initialRows ?? null);
  const renderSource = () => {
    if (kind === 'repeat') return <RepeatWeek {...props} workTypes={workTypes} />;
    if (kind === 'copy') return <CopyDay {...props} onPreview={setPreview} />;
    if (kind === 'templates') return <Templates {...props} onPreview={setPreview} />;
    return <Phrase workTypes={workTypes} onPreview={setPreview} />;
  };
  return (
    <Modal title={preview ? 'Предпросмотр работ' : titles[kind]} onCancel={onClose} open footer={null}>
      <div className="journal-dialog">
        <div hidden={Boolean(preview)} className="journal-dialog">
          {renderSource()}
        </div>
        {preview && <Preview entries={preview} existingRows={existingRows} existingHours={existingHours} existingInvalid={existingInvalid} workTypes={workTypes}
          onBack={() => setPreview(null)} onAccept={(entries, mode) => { onApply(entries, mode); onClose(); }} />}
      </div>
    </Modal>
  );
}

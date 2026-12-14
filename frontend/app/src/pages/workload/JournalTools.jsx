import { useEffect, useRef, useState } from 'react';
import dayjs from 'dayjs';
import { Alert, Button, DatePicker, Input, Modal, Radio, Spin } from 'antd';
import { AudioOutlined, DeleteOutlined } from '@ant-design/icons';
import { useDailyRange } from '../../api/queries';
import { displayDuration, parseWorkPhrases, PLACES, sumHours } from './journal';
import { startDictation } from './dictation';

const titles = { copy: 'Скопировать день', templates: 'Шаблоны работ', phrase: 'Записать фразой' };
const toPreviewRows = (log) => log.actual.entries.map((entry) => ({
  workTypeId: entry.work_type_id, hours: entry.duration_hours, place: entry.location, comment: entry.comment ?? '',
}));

function CopyDay({ date, today, schoolId, teacherId, onPreview }) {
  const [source, setSource] = useState(() => dayjs(date).subtract(1, 'day').format('YYYY-MM-DD'));
  const dayQuery = useDailyRange(schoolId, { dateFrom: source, dateTo: source, teacherId });
  const day = !dayQuery.isPlaceholderData && dayQuery.data?.items.find((item) => item.work_date === source);
  const hasRows = Boolean(day?.actual?.entries?.length);
  return (
    <>
      <label className="journal-field">
        День, из которого копируем
        <DatePicker value={dayjs(source)} format="D MMMM YYYY" inputReadOnly allowClear={false}
          disabledDate={(value) => value.format('YYYY-MM-DD') > today || value.format('YYYY-MM-DD') === date}
          onChange={(value) => value && setSource(value.format('YYYY-MM-DD'))} />
      </label>
      {dayQuery.isFetching && <Spin size="small" />}
      {dayQuery.isError && <Alert type="error" showIcon message="Не удалось загрузить день" action={<Button onClick={() => dayQuery.refetch()}>Повторить</Button>} />}
      {!dayQuery.isFetching && !dayQuery.isError && !hasRows && <p>За выбранный день нет работ.</p>}
      <p>Перенесём работы и их комментарии. Вид дня, заметка о дне и статус относятся к выбранному дню.</p>
      <Button type="primary" disabled={!hasRows || dayQuery.isFetching || dayQuery.isError} onClick={() => onPreview(toPreviewRows(day))}>
        Предпросмотр
      </Button>
    </>
  );
}

function Templates({ templates, templateIssue, onAdd, onRemove, onPreview }) {
  const [name, setName] = useState('');
  const [removing, setRemoving] = useState(null);
  return (
    <>
      <p>Шаблон содержит вид работы, длительность и место. Вместе с избранными и недавними видами он хранится в этом браузере для текущего аккаунта и школы до очистки данных браузера.</p>
      {!templates.length && <p className="journal-muted">Сохранённых шаблонов пока нет.</p>}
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
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <label className="journal-field">
        Название нового шаблона
        <Input value={name} maxLength={60} onChange={(event) => setName(event.target.value)} disabled={Boolean(templateIssue)} />
      </label>
      {templateIssue && <p className="journal-muted">{templateIssue}</p>}
      <Button disabled={Boolean(templateIssue) || !name.trim()} onClick={() => { onAdd(name.trim()); setName(''); }}>
        Сохранить текущие работы как шаблон
      </Button>
    </>
  );
}

function Phrase({ workTypes, onPreview }) {
  const [text, setText] = useState('');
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
      <p className="journal-muted">Пишите по одной работе в строке. Текст разбирается в этой вкладке.</p>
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
      <Button type="primary" disabled={!text.trim() || listening} onClick={() => onPreview(parseWorkPhrases(text, workTypes))}>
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
      {unknownTotal && <Alert type="warning" showIcon message="Проверьте длительность уже добавленных работ" />}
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

export default function JournalTools({ kind, onClose, existingRows, existingHours, existingInvalid, workTypes, onApply, ...props }) {
  const [preview, setPreview] = useState(null);
  const renderSource = () => {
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

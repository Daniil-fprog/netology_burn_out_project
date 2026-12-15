import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Modal } from 'antd';
import { UploadOutlined } from '@ant-design/icons';
import { schoolsApi } from '../api/endpoints';
import { getToken } from '../api/tokenStore';
import { teacherDirectoryKey, teacherSaveError } from './directoryData';
import { decodeTeacherCsv, parseTeacherCsv } from './teacherCsv';

export default function TeacherCsvImport({ school, teachers, onClose }) {
  const queryClient = useQueryClient();
  const input = useRef(null);
  const currentFile = useRef(0);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const [sending, setSending] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const completed = rows.filter(({ state }) => state === 'done').length;
  const invalid = rows.filter(({ state }) => state === 'invalid').length;
  const sendable = rows.filter(({ state }) => ['ready', 'retry'].includes(state));
  const failures = rows.filter(({ state }) => ['retry', 'failed'].includes(state)).length;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const chooseFile = async (event) => {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file || inFlight.current) return;
    const requestId = ++currentFile.current;
    setFileName(file.name);
    setRows([]);
    setError('');
    setAttempted(false);
    setReading(true);
    try {
      const text = decodeTeacherCsv(await file.arrayBuffer());
      const result = parseTeacherCsv(text, new Set(teachers.map((teacher) => teacher.external_id)));
      if (mounted.current && currentFile.current === requestId) setRows(result);
    } catch (e) {
      if (mounted.current && currentFile.current === requestId) setError(e.message || 'Файл не удалось прочитать.');
    } finally {
      if (mounted.current && currentFile.current === requestId) setReading(false);
    }
  };

  const sendRows = async () => {
    if (inFlight.current || reading || !sendable.length) return;
    inFlight.current = true;
    const token = getToken();
    setAttempted(true);
    setSending(true);

    const changeRow = (line, state, errors = []) => {
      if (mounted.current) setRows((previous) => previous.map((row) => (row.line === line ? { ...row, state, errors } : row)));
    };
    try {
      for (const { line, external_id, full_name, subject } of sendable) {
        if (!mounted.current || getToken() !== token) break;
        changeRow(line, 'sending');
        try {
          const teacher = await schoolsApi.createTeacher(school.id, { external_id, full_name, subject });
          if (mounted.current && getToken() === token) {
            queryClient.setQueryData(teacherDirectoryKey(school.id), (previous) => (
              previous && !previous.some(({ id }) => id === teacher.id) ? [...previous, teacher] : previous
            ));
          }
          changeRow(line, 'done');
        } catch (e) {
          const retryable = !e.status || e.status >= 500 || [408, 429].includes(e.status);
          changeRow(line, retryable ? 'retry' : 'failed', [teacherSaveError(e)]);
          if ([401, 403, 404].includes(e.status)) break;
        }
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) setSending(false);
      if (getToken() === token) queryClient.invalidateQueries({ queryKey: ['schools', school.id, 'teachers'] });
    }
  };

  return (
    <Modal
      open
      title="Импорт педагогов из CSV"
      okText={attempted ? `Повторить или продолжить (${sendable.length})` : `Добавить педагогов (${sendable.length})`}
      cancelText={attempted ? 'Закрыть' : 'Отмена'}
      onOk={sendRows}
      onCancel={() => { if (!inFlight.current) onClose(); }}
      okButtonProps={{ disabled: reading || !sendable.length }}
      cancelButtonProps={{ disabled: sending }}
      confirmLoading={sending}
      closable={!sending}
      maskClosable={!sending}
      keyboard={!sending}
    >
      <p>Школа <strong>{school.name}</strong></p>
      <p className="directory-helper">В Excel сохраните таблицу в формате CSV со столбцами «Код», «ФИО» и «Предмет». ФИО можно оставить пустым. Профили создаются без привязки к учётным записям.</p>
      <div className="directory-actions" style={{ marginTop: 12 }}>
        <input ref={input} type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" onChange={chooseFile} hidden />
        <Button icon={<UploadOutlined />} disabled={sending} loading={reading} onClick={() => input.current.click()}>Выбрать CSV</Button>
        {fileName && <span className="directory-helper">{fileName}</span>}
      </div>
      {error && <Alert type="error" showIcon message={error} style={{ marginTop: 12 }} />}
      {rows.length > 0 && (
        <>
          <p className="directory-summary" role="status" style={{ marginTop: 12 }}>
            {sending ? `Добавлено ${completed} из ${rows.length}` : `${sendable.length} к отправке`}
            {!sending && completed > 0 && <span>{completed} добавлено</span>}
            {invalid > 0 && <span>{invalid} с ошибками в файле</span>}
            {failures > 0 && <span>{failures} с ошибками отправки</span>}
          </p>
          <div className="directory-list directory-import-preview" role="list" aria-label="Предпросмотр импорта" tabIndex={0}>
            {rows.map((row) => (
              <div key={row.line} className="directory-entry" role="listitem">
                <strong>{row.full_name || row.external_id || `Строка ${row.line}`}</strong>
                <span className="directory-helper">{[`Строка ${row.line}`, row.external_id, row.subject].filter(Boolean).join(' / ')}</span>
                {row.state === 'done' && <span className="directory-helper">Добавлен</span>}
                {row.errors.length > 0 && <span className="directory-helper directory-import-errors">{row.errors.join(' ')}</span>}
              </div>
            ))}
          </div>
        </>
      )}
    </Modal>
  );
}

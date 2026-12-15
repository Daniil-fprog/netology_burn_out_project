import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import dayjs from 'dayjs';
import { Alert, App, Button, Card, Dropdown, Grid, Pagination, Select, Tabs, Tag } from 'antd';
import { DownloadOutlined, RightOutlined } from '@ant-design/icons';
import { useSession } from '../session/SessionContext';
import { useTeacherDirectory } from './directoryData';
import { API_MODE } from '../api/http';
import { useSurvey, useDailyRange, useSurveyList, useSurveyResponses } from '../api/queries';
import { surveysApi } from '../api/endpoints';
import { saveBlob } from '../api/download';
import { PageHead, StatusTag } from '../components/common';
import { TableSkeleton } from '../components/Skeletons';
import { PAGE_SIZES } from '../components/ServerTable';
import { CADENCE_LABELS, RESPONSE_STATUS, ResponseStatus, ScoreSquare, periodLabel, ToneChip } from '../components/SurveyQuestions';
import HistoryPeriod, { dateKey, historyRange } from '../surveys/HistoryPeriod';
import { formatTime } from './workload/journal';
import useReportFilters from './reports/useReportFilters';
import '../surveys/surveys.css';
import './reports/history.css';

const EXPORT_FORMATS = [
  ...(API_MODE === 'mock' ? [] : [{ key: 'xlsx', label: 'Нагрузка и анкеты (Excel)' }]),
  { key: 'csv', label: 'Ответы (CSV)' },
  { key: 'json', label: 'Ответы (JSON)' },
];

const STATUS_OPTIONS = Object.entries(RESPONSE_STATUS).map(([value, { label }]) => ({ value, label }));

function useHistoryView(section) {
  const { get, set, search } = useReportFilters(section);
  const range = historyRange(get('from'), get('to'));
  const pageParam = Number(get('page'));
  const sizeParam = Number(get('size'));
  const page = Number.isSafeInteger(pageParam) && pageParam > 0 ? pageParam : 1;
  const pageSize = PAGE_SIZES.includes(sizeParam) ? sizeParam : PAGE_SIZES[0];
  const reset = () => set({ from: null, to: null, teacher: null, survey: null, status: null, size: null, page: null });
  return { get, set, reset, range, page, pageSize, search };
}

const shortScores = {
  fatigue_frequency: 'Усталость', emotional_drain_frequency: 'Истощение', work_thoughts_after_hours: 'Мысли о работе',
  persistent_exhaustion: 'Истощение', morning_dread: 'Тяжесть утром', emotional_distance: 'Отстранённость',
  fatigue_score: 'Усталость', stress_score: 'Стресс', workload_perception: 'Нагрузка',
  emotional_exhaustion_today: 'Истощение', recovery_capacity: 'Восстановление', control_over_tasks: 'Контроль задач',
};

function Scores({ response, questions, fallback }) {
  if (response.consent_revoked_at || !questions?.length) {
    return fallback ? <span className="muted">{response.consent_revoked_at ? 'Согласие отозвано' : fallback}</span> : null;
  }
  return (
    <span className="mera-history-scores" aria-label="Оценки">
      {questions.map(({ id, title, min, max }) => (
        <span key={id} className="mera-history-score">
          <span>{shortScores[id] ?? title ?? id}</span>
          <ScoreSquare value={response.answers?.[id]} title={title} min={min} max={max} />
        </span>
      ))}
    </span>
  );
}

function SurveyEntry({ response, backTo, showTone, name }) {
  const survey = useSurvey(response.school_id, response.survey_code, response.survey_version);
  const questions = survey.data?.questions.filter((q) => q.type === 'integer_scale');
  const fallback = survey.isPending ? 'Загружаем оценки…' : survey.isError ? 'Оценки недоступны' : 'Нет оценок';
  const daily = response.cadence === 'daily';
  const date = dayjs(response.assessment_date);
  const period = daily ? date.format('D MMMM YYYY') : periodLabel(response);
  return (
    <details className="response-entry">
      <summary>
        <span className="response-period">
          <strong>{name || period}</strong>
          <span>{name ? period + ' · ' : daily && date.format('dddd') + ' · '}{CADENCE_LABELS[response.cadence]}</span>
        </span>
        <ResponseStatus status={response.status} />
        <RightOutlined aria-hidden />
        <Scores response={response} questions={questions?.slice(0, 3)} fallback={fallback} />
      </summary>
      <div className="response-more">
        <Scores response={response} questions={questions?.slice(3)} />
        <div className="response-links">
          {!daily && <span>Дата заполнения · {date.format('D MMMM YYYY')}</span>}
          {showTone && !response.consent_revoked_at && response.text_analyses?.length > 0 && (
            <span>Тон комментария <ToneChip analyses={response.text_analyses} /></span>
          )}
          <Link to={`/history/${response.id}`} state={{ backTo }}>Посмотреть ответы <RightOutlined aria-hidden /></Link>
        </div>
      </div>
    </details>
  );
}

function HistoryError({ query, title }) {
  return <Alert type="error" showIcon message={title} description={query.error?.message}
    action={<Button size="small" onClick={() => query.refetch()}>Повторить</Button>} />;
}

function HistoryList({ query, view, title, empty, children }) {
  const mobile = !Grid.useBreakpoint().md;
  const { page, pageSize, set } = view;
  if ((query.isError && !query.data) || query.isPaused) return <HistoryError query={query} title={title} />;
  if (query.isPending || query.isPlaceholderData) return <TableSkeleton rows={6} />;
  const { items, total } = query.data;
  return (
    <>
      {items.length ? items.map(children) : <p className="muted">{empty}</p>}
      {(total > pageSize || page > 1) && (
        <Pagination simple={mobile} current={page} pageSize={pageSize} total={total}
          showTotal={mobile ? undefined : (count, [from, to]) => `${from}–${to} из ${count}`}
          showSizeChanger={!mobile && total > PAGE_SIZES[0]} pageSizeOptions={PAGE_SIZES}
          onChange={(value, size) => set({ page: size === pageSize && value > 1 ? value : undefined, size: size !== PAGE_SIZES[0] ? size : undefined })}
          className="mera-history-pagination" />
      )}
    </>
  );
}

function ReportButton({ schoolId, schoolName, range, teacherId, teacherName, surveyCode, surveyTitle, status }) {
  const { message, modal } = App.useApp();
  const confirmExport = (format) => {
    const dateFrom = dateKey(range[0]);
    const dateTo = dateKey(range[1]);
    const dates = range[0].isSame(range[1], 'day')
      ? range[0].format('D MMMM YYYY')
      : `${range[0].format('D MMM YYYY')} — ${range[1].format('D MMM YYYY')}`;
    modal.confirm({
      title: `Скачать отчёт в ${format.toUpperCase()}?`,
      content: (
        <div className="mera-export-scope">
          <p><b>{schoolName}</b><br />{dates}</p>
          <p>{teacherId ? teacherName(teacherId) : 'Все педагоги'} · {surveyTitle || 'Все анкеты'} · {RESPONSE_STATUS[status ?? 'approved'].label}</p>
          <p>Выгрузка включает все страницы. Тексты комментариев и анализ тона исключены.</p>
          {format === 'xlsx' && <p>В отчёт войдут и журналы нагрузки за этот период{surveyCode || status ? ' по педагогам с подходящими анкетами' : ''}.</p>}
        </div>
      ),
      okText: 'Скачать',
      cancelText: 'Отмена',
      onOk: async () => {
        try {
          const blob = await surveysApi.export(schoolId, { format, dateFrom, dateTo, teacherId, surveyCode, status });
          const name = schoolName.trim().replace(/[\\/:*?"<>|\s\x00-\x1f]+/g, '_');
          const filename = format === 'xlsx'
            ? `Отчет_${name}_${range[0].format('DD.MM.YYYY')}_${range[1].format('DD.MM.YYYY')}.xlsx`
            : `Ответы_${name}_${range[0].format('DD.MM.YYYY')}_${range[1].format('DD.MM.YYYY')}.${format}`;
          saveBlob(blob, filename);
        } catch (error) {
          message.error(error.message);
          throw error;
        }
      },
    });
  };

  return (
    <Dropdown trigger={['click']} menu={{ items: EXPORT_FORMATS, onClick: ({ key }) => confirmExport(key) }}>
      <Button type="primary" icon={<DownloadOutlined />}>Экспорт</Button>
    </Dropdown>
  );
}

function ResponsesTab({ schoolId, schoolName, isTeacher, teacherId: ownTeacherId, canExport, teacherName, teacherOptions, teachersReady }) {
  const view = useHistoryView('surveys');
  const { get, set, range, page, pageSize, search } = view;
  const backTo = search ? '/history?' + search : '/history';
  const surveyCode = get('survey');
  const status = Object.hasOwn(RESPONSE_STATUS, get('status')) ? get('status') : undefined;
  const requestedTeacher = get('teacher');
  const teacherId = isTeacher || (teachersReady && !teacherOptions.some((option) => option.value === requestedTeacher))
    ? undefined : requestedTeacher;
  const surveys = useSurveyList(schoolId, { catalog: true });
  const query = useSurveyResponses(schoolId, {
    dateFrom: dateKey(range[0]), dateTo: dateKey(range[1]), surveyCode, status, teacherId, page, pageSize,
  });
  const canViewTone = (r) => isTeacher && ownTeacherId === r.teacher_id && r.status === 'approved';
  const setRange = ([from, to]) => set({ from: dateKey(from), to: dateKey(to), page: undefined });

  const surveyTitle = (code) => surveys.data?.find((s) => s.code === code)?.title ?? code;
  const surveyOptions = (surveys.data ?? []).filter((s) => s.is_current !== false)
    .map((s) => ({ value: s.code, label: CADENCE_LABELS[s.cadence] ?? s.title }));

  return (
    <>
      <HistoryPeriod range={range} onChange={setRange} calendarId="survey-history-calendar" label="Дата заполнения" />
      <div className="mera-history-filters">
        <Select allowClear placeholder="Все анкеты" aria-label="Анкета" value={surveyCode}
          options={surveyOptions} onChange={(value) => set({ survey: value, page: undefined })} />
        <Select allowClear placeholder="Любой статус" aria-label="Статус" value={status}
          options={STATUS_OPTIONS} onChange={(value) => set({ status: value, page: undefined })} />
        {!isTeacher && (
          <Select allowClear showSearch optionFilterProp="label" placeholder="Все педагоги" aria-label="Педагог"
            value={teacherId} options={teacherOptions} onChange={(value) => set({ teacher: value, page: undefined })} />
        )}
        <Button onClick={view.reset}>Сбросить всё</Button>
        {canExport && <ReportButton {...{ schoolId, schoolName, range, teacherId, teacherName, surveyCode, status }} surveyTitle={surveyTitle(surveyCode)} />}
      </div>

      <HistoryList query={query} view={view} title="Не удалось загрузить анкеты" empty="За выбранный период анкет нет.">
        {(r) => <SurveyEntry key={r.id} response={r} backTo={backTo} showTone={canViewTone(r)} name={isTeacher ? null : teacherName(r.teacher_id)} />}
      </HistoryList>
    </>
  );
}

const signedTime = (hours) => (hours > 0 ? '+' : '') + formatTime(hours);
const signedPercent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' });

function TimeResult({ comparison }) {
  if (!comparison) return <span className="muted">—</span>;
  const { reference, delta, label } = comparison;
  const color = delta > 0 ? 'red' : delta < 0 ? 'blue' : reference ? 'green' : 'default';
  return <Tag color={color} style={{ margin: 0 }}>{label}</Tag>;
}

function LogsTab({ schoolId, schoolName, archived, canExport, isTeacher, teacherName, teacherOptions, teachersReady }) {
  const view = useHistoryView('logs');
  const { get, set, range, page, pageSize } = view;
  const requestedTeacher = get('teacher');
  const teacherId = isTeacher || (teachersReady && !teacherOptions.some((option) => option.value === requestedTeacher))
    ? undefined : requestedTeacher;
  const query = useDailyRange(schoolId, {
    dateFrom: dateKey(range[0]), dateTo: dateKey(range[1]), teacherId, sort: 'date_desc', page, pageSize,
  });
  const { summary, comparison: period, reference_settings: settings } = query.isPlaceholderData ? {} : query.data ?? {};
  const referenceNote = settings && (
    <span className="muted">
      Ориентир — {formatTime(settings.hours_per_day)} за рабочий день с завершённым журналом.{' '}
      Не учитываются дни следующих типов — {settings.excluded_day_types.join(', ')}.{' '}
      При нулевом ориентире процент не рассчитывается.
    </span>
  );
  return (
    <>
      <HistoryPeriod range={range} onChange={([from, to]) => set({ from: dateKey(from), to: dateKey(to), page: undefined })}
        calendarId="log-history-calendar" label="Дата журнала" />
      <div className="mera-history-filters">
        {!isTeacher && <Select allowClear showSearch optionFilterProp="label" placeholder="Все педагоги" aria-label="Педагог"
          value={teacherId} options={teacherOptions} onChange={(value) => set({ teacher: value, page: undefined })} />}
        <Button onClick={view.reset}>Сбросить всё</Button>
        {canExport && <ReportButton {...{ schoolId, schoolName, range, teacherId, teacherName }} />}
      </div>
      {summary && (
        <div className="summary-line">
          <span>Всего <b>{formatTime(summary.actual_hours)}</b></span>
          <span>В выходные <b>{formatTime(summary.weekend_hours)}</b></span>
          <span>Журналов <b>{summary.observed_days}</b></span>
          <span>Завершено <b>{summary.completed_days}</b></span>
        </div>
      )}
      {period && (
        <div className="summary-line">
          <span>По завершённым журналам <b>{formatTime(period.hours)}</b></span>
          <span>ориентир <b>{formatTime(period.reference)}</b></span>
          <span>отклонение <b>{signedTime(period.delta)}{period.ratio != null && ` (${signedPercent.format(period.ratio)})`}</b></span>
          <TimeResult comparison={period} />
        </div>
      )}
      <HistoryList query={query} view={view} title="Не удалось загрузить журналы" empty="За выбранный период журналов нет.">
        {({ actual, work_date: date, day_type: type, teacher_id: id, comparison }) => (
          <details key={actual.id} className="response-entry log-entry">
            <summary>
              <span className="response-period">
                <strong>{isTeacher ? dayjs(date).format('dd, D MMMM YYYY') : teacherName(id)}</strong>
                <span>{!isTeacher && dayjs(date).format('D MMMM YYYY') + ' · '}{type}</span>
              </span>
              <StatusTag status={actual.status} />
              <b className="log-total">{formatTime(actual.total_hours)}</b>
              <RightOutlined aria-hidden />
            </summary>
            <div className="response-more">
              <div className="summary-line">
                <span>В школе <b>{formatTime(actual.at_school_hours)}</b></span>
                <span>Дома <b>{formatTime(actual.at_home_hours)}</b></span>
                <span>Другое <b>{formatTime(actual.other_hours ?? Math.max(0, actual.total_hours - actual.at_school_hours - actual.at_home_hours))}</b></span>
              </div>
              {comparison ? (
                <div className="summary-line">
                  <span>Ориентир <b>{formatTime(comparison.reference)}</b></span>
                  <span>Отклонение <b>{signedTime(comparison.delta)}
                    {comparison.ratio != null && ` (${signedPercent.format(comparison.ratio)})`}</b></span>
                  <TimeResult comparison={comparison} />
                </div>
              ) : <p className="muted">Для этого журнала нет сравнения с ориентиром.</p>}
              {isTeacher && !archived && (
                <div className="response-links"><Link to={'/my/workload?date=' + date}>Открыть журнал <RightOutlined aria-hidden /></Link></div>
              )}
            </div>
          </details>
        )}
      </HistoryList>
      {referenceNote}
    </>
  );
}

export default function History() {
  const { school, role, teacherId } = useSession();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'logs' ? 'logs' : 'surveys';
  const isTeacher = role === 'teacher';
  const canExport = Boolean(school) && ['head', 'group_head', 'system_admin'].includes(role);
  const teachers = useTeacherDirectory(isTeacher ? null : school?.id);
  const teacherItems = teachers.data;
  const byId = useMemo(() => Object.fromEntries((teacherItems ?? []).map((t) => [t.id, t])), [teacherItems]);
  const teacherName = (id) => byId[id]?.full_name ?? byId[id]?.external_id ?? '…';
  const teacherOptions = (teacherItems ?? []).map((t) => ({ value: t.id, label: `${teacherName(t.id)} · ${t.subject}` }));
  const props = {
    schoolId: school?.id, schoolName: school?.name, archived: school?.archived, isTeacher, canExport, teacherId, teacherName, teacherOptions,
    teachersReady: Boolean(teacherItems),
  };

  return (
    <div className="page mera-history">
      <PageHead title="История" sub={isTeacher ? 'Ваши анкеты и журналы нагрузки' : 'Анкеты и журналы нагрузки педагогов школы'} />
      {!school ? <Alert type="info" message="Выберите школу для просмотра истории" /> :
      <Card styles={{ body: { paddingTop: 4 } }}>
        <Tabs
          activeKey={tab}
          onChange={(key) => setParams((current) => {
            const next = new URLSearchParams(current);
            if (key === 'logs') next.set('tab', key);
            else next.delete('tab');
            return next;
          }, { replace: true })}
          items={[
            { key: 'surveys', label: 'Анкеты', children: tab === 'surveys' && <ResponsesTab key={school?.id} {...props} /> },
            { key: 'logs', label: 'Журналы нагрузки', children: tab === 'logs' && <LogsTab key={school?.id} {...props} /> },
          ]}
        />
      </Card>}
    </div>
  );
}

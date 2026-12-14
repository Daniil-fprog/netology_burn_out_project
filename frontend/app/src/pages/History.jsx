import { useMemo } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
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
import ServerTable, { PAGE_SIZES } from '../components/ServerTable';
import { CADENCE_LABELS, RESPONSE_STATUS, ResponseStatus, ScoreSquare, periodLabel, ToneChip } from '../components/SurveyQuestions';
import HistoryPeriod, { dateKey, historyRange } from '../surveys/HistoryPeriod';
import '../surveys/surveys.css';

const EXPORT_FORMATS = [
  ...(API_MODE === 'mock' ? [] : [{ key: 'xlsx', label: 'Нагрузка и анкеты (Excel)' }]),
  { key: 'csv', label: 'Ответы (CSV)' },
  { key: 'json', label: 'Ответы (JSON)' },
];

const STATUS_OPTIONS = Object.entries(RESPONSE_STATUS).map(([value, { label }]) => ({ value, label }));

function useHistoryView(prefix = '') {
  const [params, setParams] = useSearchParams();
  const paramKey = (name) => prefix ? `${prefix}-${name}` : name;
  const get = (name) => params.get(paramKey(name)) ?? undefined;
  const set = (values) => setParams((current) => {
    const next = new URLSearchParams(current);
    for (const [name, value] of Object.entries(values)) {
      const key = paramKey(name);
      if (value) next.set(key, value);
      else next.delete(key);
    }
    return next;
  }, { replace: true });
  const range = historyRange(get('from'), get('to'));
  const pageParam = Number(get('page'));
  const sizeParam = Number(get('size'));
  const page = Number.isSafeInteger(pageParam) && pageParam > 0 ? pageParam : 1;
  const pageSize = PAGE_SIZES.includes(sizeParam) ? sizeParam : PAGE_SIZES[0];
  return { get, set, range, page, pageSize };
}

function Scores({ response }) {
  const survey = useSurvey(response.school_id, response.survey_code, response.survey_version);
  if (response.consent_revoked_at) return <span className="muted">Согласие отозвано</span>;
  const questions = survey.data?.questions.filter((q) => q.type === 'integer_scale')
    ?? Object.entries(response.answers ?? {}).filter(([, v]) => Number.isInteger(v)).map(([id]) => ({ id }));
  if (!questions.length) return <span className="muted">—</span>;
  return (
    <div className="mera-history-scores" aria-label="Оценки">
      {questions.map(({ id, title, min, max }) => (
        <span key={id} className="mera-history-score">
          <span>{title ?? id}</span>
          <ScoreSquare value={response.answers?.[id]} title={title} min={min} max={max} />
        </span>
      ))}
    </div>
  );
}

function HistoryError({ query, title }) {
  return <Alert type="error" showIcon message={title} description={query.error?.message}
    action={<Button size="small" onClick={() => query.refetch()}>Повторить</Button>} />;
}

function useRowLink() {
  const navigate = useNavigate();
  return (path, state) => ({
    style: { cursor: 'pointer' },
    onClick: (event) => {
      if (event.target.closest('a, button') || window.getSelection()?.toString()) return;
      navigate(path, { state });
    },
  });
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
            : `survey_responses_${dateKey(range[0])}_${dateKey(range[1])}.${format}`;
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
  const location = useLocation();
  const rowLink = useRowLink();
  const backTo = location.pathname + location.search;
  const mobile = !Grid.useBreakpoint().md;
  const { get, set, range, page, pageSize } = useHistoryView();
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
  const columns = [
    { title: 'Период', key: 'date', render: (_, r) => <Link to={`/history/${r.id}`} state={{ backTo }} className="mera-history-detail-link">{periodLabel(r)}</Link> },
    ...(isTeacher ? [] : [{ title: 'Педагог', dataIndex: 'teacher_id', render: teacherName }]),
    { title: 'Анкета', dataIndex: 'cadence', render: (v, r) => <span title={surveyTitle(r.survey_code)}>{CADENCE_LABELS[v] ?? v}</span> },
    { title: 'Статус', dataIndex: 'status', render: (v) => <ResponseStatus status={v} /> },
    { title: 'Оценки', key: 'scores', render: (_, r) => <Scores response={r} /> },
    ...(isTeacher ? [{ title: 'Тон текста', key: 'tone', render: (_, r) => canViewTone(r) && r.text_analyses?.length
      ? <ToneChip analyses={r.text_analyses} short /> : <span className="muted">—</span> }] : []),
  ];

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
        {canExport && <ReportButton {...{ schoolId, schoolName, range, teacherId, teacherName, surveyCode, status }} surveyTitle={surveyTitle(surveyCode)} />}
      </div>

      {query.isError && !query.data ? <HistoryError query={query} title="Не удалось загрузить анкеты" /> : mobile ? (
        query.isPending || query.isPlaceholderData ? <TableSkeleton rows={6} /> : (
          <>
            {!query.data?.items.length && <p className="muted">За выбранный период анкет нет.</p>}
            {query.data?.items.map((r) => (
              <Link key={r.id} to={`/history/${r.id}`} state={{ backTo }} className="history-item mera-history-item">
                <div className="mera-history-item-heading">
                  <strong>{CADENCE_LABELS[r.cadence]} · {periodLabel(r)}</strong>
                  <RightOutlined className="muted" aria-hidden />
                </div>
                <div className="muted history-item-meta">
                  {!isTeacher && <span>{teacherName(r.teacher_id)}</span>}
                  <ResponseStatus status={r.status} />
                  {canViewTone(r) && <ToneChip analyses={r.text_analyses} short />}
                </div>
                <Scores response={r} />
              </Link>
            ))}
            {(query.data?.total > pageSize || page > 1) && (
              <Pagination simple current={page} pageSize={pageSize} total={query.data.total}
                onChange={(value) => set({ page: value > 1 ? value : undefined })} className="mera-history-pagination" />
            )}
          </>
        )
      ) : (
        <ServerTable query={query} columns={columns} page={page} pageSize={pageSize}
          onRow={(row) => rowLink('/history/' + row.id, { backTo })}
          onPageChange={(p, size) => set({ page: p > 1 ? p : undefined, size: size !== PAGE_SIZES[0] ? size : undefined })}
          size="middle" locale={{ emptyText: 'За выбранный период анкет нет' }} />
      )}
    </>
  );
}

const timeNumber = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const signedTime = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
const signedPercent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' });

function TimeResult({ comparison }) {
  if (!comparison) return <span className="muted">—</span>;
  const { reference, delta, label } = comparison;
  const color = delta > 0 ? 'red' : delta < 0 ? 'blue' : reference ? 'green' : 'default';
  return <Tag color={color} style={{ margin: 0 }}>{label}</Tag>;
}

function LogsTab({ schoolId, schoolName, archived, canExport, isTeacher, teacherName, teacherOptions, teachersReady }) {
  const { get, set, range, page, pageSize } = useHistoryView('logs');
  const rowLink = useRowLink();
  const requestedTeacher = get('teacher');
  const teacherId = isTeacher || (teachersReady && !teacherOptions.some((option) => option.value === requestedTeacher))
    ? undefined : requestedTeacher;
  const query = useDailyRange(schoolId, {
    dateFrom: dateKey(range[0]), dateTo: dateKey(range[1]), teacherId, sort: 'date_desc', page, pageSize,
  });
  const summary = query.data?.summary;
  const period = query.data?.comparison;
  const settings = query.data?.reference_settings;
  const tableQuery = {
    ...query,
    data: query.data && { ...query.data, items: query.data.items.map((r) => ({ ...r, id: r.actual.id })) },
  };
  const columns = [
    { title: 'Дата', dataIndex: 'work_date', render: (value) => isTeacher && !archived
      ? <Link to={`/my/workload?date=${value}`} className="mera-history-detail-link">{dayjs(value).format('dd, D MMM')}</Link> : dayjs(value).format('dd, D MMM') },
    ...(isTeacher ? [] : [{ title: 'Педагог', dataIndex: 'teacher_id', render: teacherName }]),
    { title: 'Вид дня', dataIndex: 'day_type', render: (v) => <span className="muted">{v}</span> },
    { title: 'Статус', key: 'status', render: (_, r) => <StatusTag status={r.actual.status} /> },
    { title: 'Всего, ч', key: 'total', align: 'right', render: (_, r) => <b className="num">{timeNumber.format(r.actual.total_hours)}</b> },
    { title: 'В школе', key: 'school', align: 'right', render: (_, r) => <span className="num">{timeNumber.format(r.actual.at_school_hours)}</span> },
    { title: 'Дома', key: 'home', align: 'right', render: (_, r) => <span className="num">{timeNumber.format(r.actual.at_home_hours)}</span> },
    { title: 'Ориентир, ч', key: 'reference', align: 'right', className: 'num',
      render: (_, r) => r.comparison ? timeNumber.format(r.comparison.reference) : '—' },
    { title: 'Отклонение, ч', key: 'delta', align: 'right', className: 'num',
      render: (_, r) => r.comparison ? signedTime.format(r.comparison.delta) : '—' },
    { title: 'Отклонение, %', key: 'ratio', align: 'right', className: 'num',
      render: (_, r) => r.comparison?.ratio == null ? '—' : signedPercent.format(r.comparison.ratio) },
    { title: 'Итог', key: 'result', render: (_, r) => <TimeResult comparison={r.comparison} /> },
  ];

  return (
    <>
      <HistoryPeriod range={range} onChange={([from, to]) => set({ from: dateKey(from), to: dateKey(to), page: undefined })}
        calendarId="log-history-calendar" label="Дата журнала" />
      {!isTeacher && (
        <div className="mera-history-filters">
          <Select allowClear showSearch optionFilterProp="label" placeholder="Все педагоги" aria-label="Педагог"
            value={teacherId} options={teacherOptions} onChange={(value) => set({ teacher: value, page: undefined })} />
          {canExport && <ReportButton {...{ schoolId, schoolName, range, teacherId, teacherName }} />}
        </div>
      )}
      {summary && (
        <div className="summary-line">
          <span>Всего <b>{timeNumber.format(summary.actual_hours)} ч</b></span>
          <span>В выходные <b>{timeNumber.format(summary.weekend_hours)} ч</b></span>
          <span>Журналов <b>{summary.observed_days}</b></span>
          <span>Завершено <b>{summary.completed_days}</b></span>
        </div>
      )}
      {period && (
        <div className="summary-line">
          <span>По завершённым журналам <b>{timeNumber.format(period.hours)} ч</b></span>
          <span>ориентир <b>{timeNumber.format(period.reference)} ч</b></span>
          <span>отклонение <b>{signedTime.format(period.delta)} ч{period.ratio != null && ` (${signedPercent.format(period.ratio)})`}</b></span>
          <TimeResult comparison={period} />
        </div>
      )}
      {query.isError && !query.data ? <HistoryError query={query} title="Не удалось загрузить журналы" /> : (
        <ServerTable scroll={{ x: 'max-content' }}
          onRow={isTeacher && !archived ? (row) => rowLink('/my/workload?date=' + row.work_date) : undefined}
          footer={() => settings && (
            <span className="muted">
              Ориентир — {timeNumber.format(settings.hours_per_day)} ч за рабочий день с завершённым журналом.{' '}
              Исключённые типы дней — {settings.excluded_day_types.join(', ')}.{' '}
              При нулевом ориентире процент не рассчитывается.
            </span>
          )}
          query={tableQuery} columns={columns} page={page} pageSize={pageSize}
          onPageChange={(p, size) => set({ page: p > 1 ? p : undefined, size: size !== PAGE_SIZES[0] ? size : undefined })}
          size="middle" locale={{ emptyText: 'За выбранный период журналов нет' }} />
      )}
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

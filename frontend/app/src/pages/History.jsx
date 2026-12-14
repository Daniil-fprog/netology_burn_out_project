import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import dayjs from 'dayjs';
import {
  App, Button, Card, DatePicker, Dropdown, Grid, Pagination, Select, Table, Tabs, Tag,
} from 'antd';
import { DownloadOutlined, DownOutlined, RightOutlined } from '@ant-design/icons';
import { useSession } from '../session/SessionContext';
import {
  useAllTeachers, useDailyRange, useSurvey, useSurveyList, useSurveyResponses,
} from '../api/queries';
import { API_MODE } from '../api/http';
import { surveysApi } from '../api/endpoints';
import { saveBlob } from '../api/download';
import { PageHead, StatusTag } from '../components/common';
import { TableSkeleton } from '../components/Skeletons';
import ServerTable from '../components/ServerTable';
import {
  CADENCE_LABELS, ResponseStatus, ScoreSquare, periodLabel, ToneChip,
} from '../components/SurveyQuestions';
import { colors } from '../theme';

const fmtDate = (d) => d.format('YYYY-MM-DD');
const EXPORT_FORMATS = [
  ...(API_MODE === 'mock' ? [] : [{ key: 'xlsx', label: 'Нагрузка и анкеты (Excel)' }]),
  { key: 'csv', label: 'Ответы (CSV)' },
  { key: 'json', label: 'Ответы (JSON)' },
];

function Scores({ r }) {
  const survey = useSurvey(r.school_id, r.survey_code, r.survey_version);
  const scales = survey.data?.questions.filter((q) => q.type === 'integer_scale')
    ?? Object.keys(r.answers).filter((id) => Number.isInteger(r.answers[id])).map((id) => ({ id }));
  if (!scales.length) return <span className="muted">—</span>;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
      {scales.map((q) => <ScoreSquare key={q.id} value={r.answers[q.id]} title={q.title} />)}
    </div>
  );
}

function TextCell({ r, own }) {
  if (!own) return <span className="muted">скрыт</span>;
  if (r.status !== 'approved' || !r.text_analyses?.length) return <span className="muted">{r.text_analyses?.length ? 'после отправки' : '—'}</span>;
  return <ToneChip analyses={r.text_analyses} short />;
}

function ReportButton({ schoolId, schoolName, range, filters }) {
  const { message } = App.useApp();
  const mobile = !Grid.useBreakpoint().md;
  const [exporting, setExporting] = useState(false);

  const doExport = async (format) => {
    setExporting(true);
    try {
      const blob = await surveysApi.export(schoolId, { ...filters, format, dateFrom: fmtDate(range[0]), dateTo: fmtDate(range[1]) });
      const name = schoolName.trim().replace(/[\\/:*?"<>|\s\x00-\x1f]+/g, '_');
      const filename = format === 'xlsx'
        ? `Отчет_${name}_${range[0].format('DD.MM.YYYY')}_${range[1].format('DD.MM.YYYY')}.xlsx`
        : `Ответы_${name}_${range[0].format('DD.MM.YYYY')}_${range[1].format('DD.MM.YYYY')}.${format}`;
      saveBlob(blob, filename);
    } catch (e) {
      message.error(e.message);
    } finally {
      setExporting(false);
    }
  };

  return (
    <Dropdown.Button
      type="primary"
      aria-label="Скачать отчёт"
      loading={exporting}
      icon={<DownOutlined />}
      menu={{ items: EXPORT_FORMATS, onClick: ({ key }) => doExport(key) }}
      onClick={() => doExport(API_MODE === 'mock' ? 'csv' : 'xlsx')}
      style={{ marginLeft: 8, width: 'auto' }}
    >
      <DownloadOutlined />{!mobile && (API_MODE === 'mock' ? ' Экспорт CSV' : ' Отчёт Excel')}
    </Dropdown.Button>
  );
}

function ResponsesTab({ schoolId, range, setRange, isTeacher, canExport, teacherName, teacherOptions, filters, setFilter }) {
  const navigate = useNavigate();
  const mobile = !Grid.useBreakpoint().md;
  const [pg, setPg] = useState({ page: 1, pageSize: 20 });
  const { surveyCode, status, teacherId } = filters;
  const surveys = useSurveyList(schoolId, { catalog: true });

  const changeFilter = (key, value) => {
    setFilter(key, value);
    setPg((p) => ({ ...p, page: 1 }));
  };

  const query = useSurveyResponses(schoolId, {
    dateFrom: fmtDate(range[0]), dateTo: fmtDate(range[1]), surveyCode, status, teacherId, page: pg.page, pageSize: pg.pageSize,
  });

  const surveyTitle = (code) => surveys.data?.find((s) => s.code === code)?.title ?? code;
  const columns = [
    { title: 'Период', key: 'date', render: (_, r) => <span style={{ whiteSpace: 'nowrap' }}>{periodLabel(r)}</span> },
    ...(isTeacher ? [] : [{ title: 'Педагог', dataIndex: 'teacher_id', render: (v) => teacherName(v) }]),
    { title: 'Анкета', dataIndex: 'cadence', render: (v, r) => <span title={surveyTitle(r.survey_code)}>{CADENCE_LABELS[v] ?? v}</span> },
    { title: 'Статус', dataIndex: 'status', render: (v) => <ResponseStatus status={v} /> },
    { title: 'Оценки', key: 'scores', render: (_, r) => <Scores r={r} /> },
    { title: isTeacher ? 'Тон текста' : 'Текст', key: 'text', render: (_, r) => <TextCell r={r} own={isTeacher} /> },
  ];

  return (
    <>
      <div className="filter-bar" style={{ marginBottom: 12 }}>
        <DatePicker.RangePicker
          aria-label="Период"
          value={range}
          format="D MMM YYYY"
          allowClear={false}
          className="range-compact"
          disabledDate={(d) => d.isAfter(dayjs(), 'day')}
          onChange={(r) => { if (r) { setRange(r); setPg((p) => ({ ...p, page: 1 })); } }}
        />
        <Select
          allowClear
          placeholder="Все анкеты"
          aria-label="Анкета"
          value={surveyCode}
          style={{ minWidth: 170 }}
          options={(surveys.data ?? []).filter((s) => s.is_current !== false).map((s) => ({ value: s.code, label: CADENCE_LABELS[s.cadence] ?? s.title }))}
          onChange={(v) => changeFilter('survey', v)}
        />
        <Select
          allowClear
          placeholder="Любой статус"
          aria-label="Статус"
          value={status}
          style={{ minWidth: 170 }}
          options={[{ value: 'draft', label: 'черновик' }, { value: 'approved', label: 'отправлена' }, { value: 'withdrawn', label: 'отозвана' }, { value: 'deactivated', label: 'деактивирована' }]}
          onChange={(v) => changeFilter('status', v)}
        />
        {!isTeacher && (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="Поиск по педагогу"
            aria-label="Педагог"
            value={teacherId}
            style={{ minWidth: 240 }}
            options={teacherOptions}
            onChange={(v) => changeFilter('teacher', v)}
          />
        )}
      </div>

      {mobile ? (
        query.isPending ? <TableSkeleton rows={6} /> : (
          <>
            {!query.data.items.length && <div className="muted" style={{ padding: '16px 0' }}>За этот период анкет нет.</div>}
            {query.data.items.map((r) => (
              <Link key={r.id} to={`/history/${r.id}`} className="history-item">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 500 }}>{CADENCE_LABELS[r.cadence]} · {periodLabel(r)}</div>
                  <div className="muted history-item-meta">{!isTeacher && `${teacherName(r.teacher_id)} · `}<ResponseStatus status={r.status} />{isTeacher && r.status === 'approved' && <ToneChip analyses={r.text_analyses} short />}</div>
                  <div style={{ marginTop: 8 }}><Scores r={r} /></div>
                </div>
                <RightOutlined className="muted" aria-hidden />
              </Link>
            ))}
            {query.data.total > pg.pageSize && (
              <Pagination simple current={pg.page} pageSize={pg.pageSize} total={query.data.total} onChange={(page) => setPg((p) => ({ ...p, page }))} style={{ marginTop: 12, textAlign: 'center' }} />
            )}
          </>
        )
      ) : (
        <ServerTable
          query={query}
          columns={columns}
          page={pg.page}
          pageSize={pg.pageSize}
          onPageChange={(page, pageSize) => setPg({ page, pageSize })}
          size="middle"
          onRow={(r) => ({ onClick: () => navigate(`/history/${r.id}`), style: { cursor: 'pointer' } })}
          locale={{ emptyText: 'За этот период анкет нет' }}
        />
      )}
      <div className="muted" style={{ fontSize: 13, marginTop: 12, lineHeight: 1.5 }}>
        {isTeacher
          ? 'Тексты ответов и тон комментариев видите только вы.'
          : `Тексты ответов руководителю не показываются.${canExport ? ' Выгрузка учитывает период, педагога, тип и статус анкеты. Без выбора статуса выгружаются только отправленные анкеты.' : ''}`}
      </div>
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

function LogsTab({ schoolId, range, setRange, archived, isTeacher, teacherName, teacherOptions, teacherId, setTeacherId }) {
  const navigate = useNavigate();
  const [pg, setPg] = useState({ page: 1, pageSize: 20 });
  const query = useDailyRange(schoolId, {
    dateFrom: fmtDate(range[0]), dateTo: fmtDate(range[1]), teacherId, sort: 'date_desc', page: pg.page, pageSize: pg.pageSize,
  });
  const s = query.data?.summary;
  const period = query.data?.comparison;
  const settings = query.data?.reference_settings;
  const tableQuery = useMemo(() => ({
    ...query,
    data: query.data && { ...query.data, items: query.data.items.map((r) => ({ ...r, id: r.actual.id })) },
  }), [query]);

  const columns = [
    { title: 'Дата', dataIndex: 'work_date', render: (v) => <span style={{ whiteSpace: 'nowrap' }}>{dayjs(v).format('dd, D MMM')}</span> },
    ...(isTeacher ? [] : [{ title: 'Педагог', dataIndex: 'teacher_id', render: (v) => teacherName(v) }]),
    { title: 'Вид дня', dataIndex: 'day_type', render: (v) => <span className="muted">{v}</span> },
    { title: 'Статус', key: 'status', render: (_, r) => <StatusTag status={r.actual.status} /> },
    { title: 'Всего, ч', key: 'total', align: 'right', render: (_, r) => <b className="num" style={{ color: colors.factText }}>{timeNumber.format(r.actual.total_hours)}</b> },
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
      <div className="filter-bar" style={{ marginBottom: 12 }}>
        <DatePicker.RangePicker
          aria-label="Период"
          value={range}
          format="D MMM YYYY"
          allowClear={false}
          className="range-compact"
          onChange={(r) => { if (r) { setRange(r); setPg((p) => ({ ...p, page: 1 })); } }}
        />
        {!isTeacher && (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="Поиск по педагогу"
            aria-label="Педагог"
            value={teacherId}
            style={{ minWidth: 240 }}
            options={teacherOptions}
            onChange={(v) => { setTeacherId(v); setPg((p) => ({ ...p, page: 1 })); }}
          />
        )}
      </div>
      {s && (
        <div className="summary-line">
          <span>Всего <b>{timeNumber.format(s.actual_hours)} ч</b></span>
          <span>в выходные <b>{timeNumber.format(s.weekend_hours)} ч</b></span>
          <span>журналов <b>{s.observed_days}</b></span>
          <span>завершено <b>{s.completed_days}</b></span>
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
      <ServerTable
        scroll={{ x: 'max-content' }}
        query={tableQuery}
        columns={columns}
        page={pg.page}
        pageSize={pg.pageSize}
        onPageChange={(page, pageSize) => setPg({ page, pageSize })}
        size="middle"
        onRow={isTeacher && !archived ? () => ({ onClick: () => navigate('/my/workload'), style: { cursor: 'pointer' } }) : undefined}
        locale={{ emptyText: 'За этот период журналов нет' }}
        footer={() => settings && (
          <span className="muted">
            Ориентир — {timeNumber.format(settings.hours_per_day)} ч за рабочий день с завершённым журналом.{' '}
            Исключённые типы дней — {settings.excluded_day_types.join(', ')}.{' '}
            При нулевом ориентире процент не рассчитывается.
          </span>
        )}
      />
    </>
  );
}

const defaultRange = () => [dayjs().subtract(29, 'day'), dayjs()];

export default function History() {
  const [activeTab, setActiveTab] = useState('surveys');
  const [surveyRange, setSurveyRange] = useState(defaultRange);
  const [logRange, setLogRange] = useState(defaultRange);
  const [logTeacher, setLogTeacher] = useState();
  const [params, setParams] = useSearchParams();
  const surveyFilters = {
    surveyCode: params.get('survey') || undefined,
    status: params.get('status') || undefined,
    teacherId: params.get('teacher') || undefined,
  };
  const setFilter = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  };
  const { school, role } = useSession();
  const isTeacher = role === 'teacher';
  const canExport = ['head', 'group_head', 'system_admin'].includes(role);
  const teachers = useAllTeachers(school?.id, { enabled: !isTeacher });
  const byId = useMemo(() => Object.fromEntries((teachers.data?.items ?? []).map((t) => [t.id, t])), [teachers.data]);
  const teacherName = (id) => byId[id]?.full_name ?? byId[id]?.external_id ?? '…';
  const teacherOptions = (teachers.data?.items ?? []).map((t) => ({ value: t.id, label: `${t.full_name ?? t.external_id} · ${t.subject}` }));
  const props = {
    schoolId: school?.id, archived: school?.archived, isTeacher, canExport, teacherName, teacherOptions,
  };

  return (
    <div className="page">
      <PageHead
        title="История"
        sub={isTeacher ? 'Ваши анкеты и журналы нагрузки' : 'Анкеты и журналы нагрузки педагогов школы. Тексты ответов не показываются.'}
      />
      <Card styles={{ body: { paddingTop: 4 } }}>
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          tabBarExtraContent={canExport && school ? (
            <ReportButton
              schoolId={school.id}
              schoolName={school.name}
              range={activeTab === 'surveys' ? surveyRange : logRange}
              filters={activeTab === 'surveys' ? surveyFilters : { teacherId: logTeacher }}
            />
          ) : null}
          items={[
            { key: 'surveys', label: 'Анкеты', children: <ResponsesTab {...props} filters={surveyFilters} setFilter={setFilter} range={surveyRange} setRange={setSurveyRange} /> },
            { key: 'logs', label: 'Журналы нагрузки', children: <LogsTab {...props} teacherId={logTeacher} setTeacherId={setLogTeacher} range={logRange} setRange={setLogRange} /> },
          ]}
        />
      </Card>
    </div>
  );
}

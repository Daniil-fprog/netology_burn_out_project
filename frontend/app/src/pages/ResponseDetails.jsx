import { Link, useLocation, useParams } from 'react-router-dom';
import dayjs from 'dayjs';
import { Alert, App, Button, Card, Result, Skeleton, Spin } from 'antd';
import { EditOutlined, LeftOutlined } from '@ant-design/icons';
import { useSession } from '../session/SessionContext';
import WithdrawalActions from '../components/WithdrawalActions';
import { PageHelp } from '../components/SiteTour';
import { useTeacherDirectory } from './directoryData';
import { useSurveyList, useDeactivateResponse, useSurvey, useSurveyResponse, useSurveyResponses } from '../api/queries';
import { CADENCE_LABELS, consentLabel, ResponseStatus, ScoreSquare, periodLabel, TONES } from '../components/SurveyQuestions';
import '../surveys/surveys.css';

function ToneBlock({ analysis }) {
  if (!analysis) return null;
  if (analysis.status === 'pending' || analysis.status === 'processing') {
    return <div className="tone mera-tone-wait"><Spin size="small" /> Тон комментария анализируется…</div>;
  }
  if (analysis.status === 'failed' || !analysis.result) {
    return <div className="tone"><span className="muted">Не удалось оценить тон комментария.</span></div>;
  }

  const { sentiment_label: label, sentiment_score: score, model_confidence: conf } = analysis.result;
  const tone = TONES[label] ?? TONES.neutral;
  return (
    <div className="tone">
      <div className="tone-head">
        <span className="muted">Тон комментария</span>
        <span className={`tone-chip ${tone.cls}`}>{tone.label}</span>
        <span className="muted">уверенность {conf}%</span>
      </div>
      <div className="tone-scale" role="img" aria-label={`Оценка тона ${score} из 100`}>
        <span className="tone-mark" style={{ left: `calc(${Math.max(0, Math.min(100, score))}% - 2px)` }} />
      </div>
      <div className="tone-axis"><span>негативный</span><span>нейтральный</span><span>позитивный</span></div>
      <div className="mera-field-hint">Автоматическая оценка тона. Модель может ошибаться.</div>
    </div>
  );
}

function ResponseError({ title, query }) {
  return <Alert type="error" showIcon message={title} description={query.error?.message}
    action={<Button size="small" onClick={() => query.refetch()}>Повторить</Button>} />;
}

export default function ResponseDetails() {
  const { responseId } = useParams();
  const { state } = useLocation();
  const { message, modal } = App.useApp();
  const { school, role, teacherId: ownId } = useSession();
  const resp = useSurveyResponse(school?.id, responseId);
  const response = resp.data;
  const survey = useSurvey(school?.id, response?.survey_code, response?.survey_version);
  const isOwn = role === 'teacher' && Boolean(ownId) && response?.teacher_id === ownId;
  const schedule = useSurveyList(school?.id, { enabled: isOwn && response?.status === 'draft' && !school.archived });
  const canEdit = isOwn && !school.archived && (!school.started_on || response.assessment_date >= school.started_on)
    && schedule.data?.some((s) => s.code === response.survey_code && s.available_on >= response.period_start && s.available_on <= response.period_end);
  const teachers = useTeacherDirectory(role === 'teacher' ? null : school?.id);
  const teacher = teachers.data?.find((t) => t.id === response?.teacher_id);
  const deactivate = useDeactivateResponse(school?.id);
  const previousResponses = useSurveyResponses(school?.id, {
    teacherId: response?.teacher_id,
    surveyCode: response?.survey_code,
    status: 'approved',
    dateTo: response?.period_start ? dayjs(response.period_start).subtract(1, 'day').format('YYYY-MM-DD') : undefined,
    pageSize: 1,
  }, { enabled: response?.status === 'approved' && Boolean(response?.period_start) });
  const previous = previousResponses.isPlaceholderData ? undefined : previousResponses.data?.items[0];
  const comparable = previous?.survey_version === response?.survey_version && previous?.survey_code === response?.survey_code
    && previous?.teacher_id === response?.teacher_id ? previous : undefined;
  const back = <Link to={state?.backTo ?? '/history'} className="mera-response-back"><LeftOutlined aria-hidden /> К истории</Link>;

  if (resp.isError && !response) {
    return (
      <div className="page page--narrow">
        {back}
        {resp.error.status === 404 ? <Result status="404" title="Анкета не найдена" subTitle="Проверьте, какая школа выбрана." />
          : <ResponseError title="Не удалось загрузить анкету" query={resp} />}
      </div>
    );
  }
  if (!response || survey.isPending) {
    return <div className="page page--narrow">{back}<Card><Skeleton active paragraph={{ rows: 8 }} /></Card></div>;
  }
  if (survey.isError && !survey.data) {
    return <div className="page page--narrow">{back}<ResponseError title="Не удалось загрузить вопросы" query={survey} /></div>;
  }

  const questions = response.consent_revoked_at ? [] : survey.data.questions;
  const scales = questions.filter((q) => q.type === 'integer_scale');
  const choices = questions.filter((q) => q.type === 'single_choice');
  const texts = questions.filter((q) => q.type === 'long_text');
  const corrections = response.lock_version - 1;
  const compareScores = comparable && scales.some((q) =>
    Number.isFinite(response.answers[q.id]) && Number.isFinite(comparable.answers[q.id]));

  const onDeactivate = () => modal.confirm({
    title: 'Деактивировать анкету?',
    content: 'Ответ перестанет учитываться в аналитике и экспорте. Действие попадёт в аудит.',
    okText: 'Деактивировать',
    okButtonProps: { danger: true },
    cancelText: 'Отмена',
    onOk: async () => {
      try {
        await deactivate.mutateAsync(response.id);
        message.success('Анкета деактивирована');
      } catch (error) {
        message.error(error.message);
        throw error;
      }
    },
  });

  return (
    <div className="page page--narrow mera-response">
      {back}
      <Card className="mera-response-card">
        <div className="details-head">
          <div className="heading-with-help"><h1>{survey.data.title}</h1><PageHelp /></div>
          <ResponseStatus status={response.status} />
        </div>
        <dl className="meta-list">
          {!isOwn && <><dt>Педагог</dt><dd>{teacher?.full_name ?? teacher?.external_id ?? '—'}</dd></>}
          <dt>Период</dt><dd>{CADENCE_LABELS[response.cadence]} · {periodLabel(response)}</dd>
          {response.cadence !== 'daily' && <><dt>Дата заполнения</dt><dd>{dayjs(response.assessment_date).format('D MMM YYYY')}</dd></>}
          <dt>{response.approved_at ? 'Отправлена' : 'Сохранена'}</dt>
          <dd>{dayjs(response.approved_at ?? response.updated_at).format('D MMM, HH:mm')}</dd>
          {response.withdrawn_at && <><dt>Отозвана</dt><dd>{dayjs(response.withdrawn_at).format('D MMM YYYY, HH:mm')}</dd></>}
          <dt>Согласие</dt><dd>{consentLabel(response)}</dd>
          <dt>Версия</dt><dd>{response.survey_version}{corrections > 0 && ` · правок ${corrections}`}</dd>
        </dl>
      </Card>

      {(scales.length > 0 || choices.length > 0) && (
        <Card size="small" className="mera-response-card" styles={{ body: { padding: '4px 16px 16px' } }}>
          {compareScores && <p className="mera-field-hint">Предыдущая отправленная анкета за {periodLabel(comparable)}.</p>}
          {scales.map((q) => {
            const value = response.answers[q.id];
            const previousValue = comparable?.answers[q.id];
            const min = q.min ?? 1;
            const max = q.max ?? 5;
            const label = q.labels?.[value];
            return (
              <div key={q.id} className="answer-row mera-response-row">
                <span>{q.title}<small className="mera-field-hint">Шкала от {min} до {max}{label && ` · ${label}`}</small></span>
                <span className="mera-response-score">
                  {Number.isFinite(value) && Number.isFinite(previousValue) && <small className="mera-field-hint">Было {previousValue}</small>}
                  <ScoreSquare value={value} title={q.title} size={32} min={min} max={max} />
                </span>
              </div>
            );
          })}
          {choices.map((q) => (
            <div key={q.id} className="answer-row mera-response-row">
              <span>{q.title}</span>
              {response.answers[q.id]
                ? <span className="choice-chip">{q.options.find((option) => option.value === response.answers[q.id])?.label ?? response.answers[q.id]}</span>
                : <span className="muted">—</span>}
            </div>
          ))}
        </Card>
      )}

      {isOwn && texts.filter((q) => response.answers[q.id]).map((q) => (
        <Card key={q.id} size="small" className="mera-response-card">
          <div className="mera-field-hint">{q.title}</div>
          <p className="answer-text">{response.answers[q.id]}</p>
          {response.status === 'approved' && <ToneBlock analysis={response.text_analyses?.find((a) => a.question_code === q.id)} />}
        </Card>
      ))}

      {response.consent_revoked_at && <Alert type="info" showIcon message="Согласие отозвано. Ответы скрыты." />}
      {isOwn && <WithdrawalActions response={response} />}
      {canEdit && response.status === 'draft' && (
        <Alert
          type="info"
          showIcon
          message="Черновик в профиле" description="Его можно исправить и отправить до конца сегодняшнего дня."
          action={<Link to={`/my/surveys?survey=${encodeURIComponent(response.survey_code)}`}><EditOutlined aria-hidden /> Открыть анкеты</Link>}
        />
      )}
      {role === 'system_admin' && ['draft', 'approved'].includes(response.status) && (
        <Button danger loading={deactivate.isPending} onClick={onDeactivate}>Деактивировать анкету</Button>
      )}
    </div>
  );
}

import WithdrawalActions from '../components/WithdrawalActions';
import { useMemo } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import dayjs from 'dayjs';
import {
  Alert, App, Button, Card, Result, Skeleton, Spin,
} from 'antd';
import { LeftOutlined, EditOutlined, LockOutlined } from '@ant-design/icons';
import { useSession } from '../session/SessionContext';
import {
  useAllTeachers, useDeactivateResponse, useSurvey, useSurveyList, useSurveyResponse,
} from '../api/queries';
import {
  CADENCE_LABELS, consentLabel, ResponseStatus, ScoreSquare, periodLabel, TONES,
} from '../components/SurveyQuestions';

function ToneBlock({ analysis }) {
  if (!analysis) return null;
  if (analysis.status === 'pending' || analysis.status === 'processing') {
    return (
      <div className="tone">
        <span className="muted" style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}>
          <Spin size="small" /> Тон комментария анализируется…
        </span>
      </div>
    );
  }
  if (analysis.status === 'failed' || !analysis.result) {
    return <div className="tone"><span className="muted" style={{ fontSize: 14 }}>Не удалось оценить тон комментария.</span></div>;
  }
  const { sentiment_label: label, sentiment_score: score, model_confidence: conf } = analysis.result;
  const t = TONES[label] ?? TONES.neutral;
  return (
    <div className="tone">
      <div className="tone-head">
        <span className="muted">Тон комментария</span>
        <span className={`tone-chip ${t.cls}`}>{t.label}</span>
        <span className="muted">уверенность {conf}%</span>
      </div>
      <div className="tone-scale" role="img" aria-label={`Оценка тона ${score} из 100`}>
        <span className="tone-mark" style={{ left: `calc(${Math.max(0, Math.min(100, score))}% - 2px)` }} />
      </div>
      <div className="tone-axis"><span>негативный</span><span>нейтральный</span><span>позитивный</span></div>
      <div className="muted" style={{ fontSize: 12, lineHeight: 1.45 }}>Автоматическая оценка модели, видна только вам. Модель может ошибаться и ничего не решает.</div>
    </div>
  );
}

export default function ResponseDetails() {
  const { responseId } = useParams();
  const navigate = useNavigate();
  const { message, modal } = App.useApp();
  const { school, role, teacherId: ownId } = useSession();
  const resp = useSurveyResponse(school?.id, responseId);
  const r = resp.data;
  const survey = useSurvey(school?.id, r?.survey_code, r?.survey_version);
  const isOwn = Boolean(ownId) && r?.teacher_id === ownId;
  const schedule = useSurveyList(school?.id, { enabled: isOwn && r?.status === 'draft' });
  const canEdit = schedule.data?.some((s) => s.code === r?.survey_code
    && s.available_on >= r.period_start && s.available_on <= r.period_end);
  const teachers = useAllTeachers(school?.id, { enabled: role !== 'teacher' });
  const teacher = teachers.data?.items.find((t) => t.id === r?.teacher_id);
  const deactivate = useDeactivateResponse(school?.id);

  const questions = useMemo(() => survey.data?.questions ?? [], [survey.data]);
  const back = <Button type="text" icon={<LeftOutlined />} onClick={() => navigate(-1)} aria-label="Назад">История</Button>;

  if (resp.isError) {
    return (
      <div className="page page--narrow">
        {back}
        <Result status="404" title="Анкета не найдена" subTitle={resp.error.status === 404 ? 'Её нет или она вам недоступна.' : resp.error.message} />
      </div>
    );
  }
  if (!r || survey.isPending) {
    return <div className="page page--narrow">{back}<Card style={{ marginTop: 8 }}><Skeleton active paragraph={{ rows: 8 }} /></Card></div>;
  }

  const scales = questions.filter((q) => q.type === 'integer_scale');
  const choices = questions.filter((q) => q.type === 'single_choice');
  const texts = questions.filter((q) => q.type === 'long_text');
  const corrections = r.lock_version - 1;

  const onDeactivate = () => modal.confirm({
    title: 'Деактивировать анкету?',
    content: 'Ответ перестанет учитываться в аналитике и экспорте. Действие попадёт в аудит.',
    okText: 'Деактивировать',
    okButtonProps: { danger: true },
    cancelText: 'Отмена',
    onOk: () => deactivate.mutateAsync(r.id).then(() => message.success('Анкета деактивирована'), (e) => message.error(e.message)),
  });

  return (
    <div className="page page--narrow">
      {back}
      <Card style={{ marginTop: 8, marginBottom: 12 }}>
        <div className="details-head">
          <h1>{survey.data.title}</h1>
          <ResponseStatus status={r.status} />
        </div>
        <dl className="meta-list">
          {!isOwn && <><dt>Педагог</dt><dd>{teacher?.full_name ?? teacher?.external_id ?? '…'}</dd></>}
          <dt>Период</dt><dd>{CADENCE_LABELS[r.cadence]} · {periodLabel(r)}</dd>
          <dt>{r.approved_at ? 'Отправлена' : 'Сохранена'}</dt><dd>{dayjs(r.approved_at ?? r.updated_at).format('D MMM, HH:mm')}</dd>
          {r.withdrawn_at && <><dt>Отозвана</dt><dd>{dayjs(r.withdrawn_at).format('D MMM YYYY, HH:mm')}</dd></>}
          <dt>Согласие</dt><dd>{consentLabel(r)}</dd>
          <dt>Версия</dt><dd>{r.survey_version}{corrections > 0 && ` · исправлялась ${corrections} раз`}</dd>
        </dl>
      </Card>

      {r.consent_revoked_at ? (
        <Alert type="info" showIcon message="Согласие отозвано. Ответы скрыты." />
      ) : <>
      <Card size="small" style={{ marginBottom: 12 }} styles={{ body: { padding: '4px 16px' } }}>
        {scales.map((q) => (
          <div key={q.id} className="answer-row">
            <span>{q.title}</span>
            <ScoreSquare value={r.answers[q.id]} title={q.title} size={32} />
          </div>
        ))}
        {choices.map((q) => (
          <div key={q.id} className="answer-row">
            <span>{q.title}</span>
            {r.answers[q.id]
              ? <span className="choice-chip">{q.options.find((o) => o.value === r.answers[q.id])?.label ?? r.answers[q.id]}</span>
              : <span className="muted">—</span>}
          </div>
        ))}
      </Card>

      {texts.length > 0 && (isOwn ? texts.filter((q) => r.answers[q.id]).map((q) => (
        <Card key={q.id} size="small" style={{ marginBottom: 12 }}>
          <div className="muted" style={{ fontSize: 14, fontWeight: 500, marginBottom: 6 }}>{q.title}</div>
          <p className="answer-text">{r.answers[q.id]}</p>
          <ToneBlock analysis={r.text_analyses?.find((a) => a.question_code === q.id)} />
        </Card>
      )) : (
        <div className="comments-note" style={{ borderTop: 0, marginTop: 0 }}>
          <LockOutlined aria-hidden />
          <div>Текстовые ответы видит только сам педагог.</div>
        </div>
      ))}

      </>}
      <WithdrawalActions response={r} />
      {isOwn && canEdit && !school?.archived && (!school?.started_on || r.assessment_date >= school.started_on) && r.status === 'draft' && (
        <Alert
          type="info"
          showIcon
          message="Это черновик"
          description="Его можно исправить и отправить до конца сегодняшнего дня."
          action={<Link to="/my/surveys"><Button icon={<EditOutlined />}>Исправить</Button></Link>}
        />
      )}
      {role === 'system_admin' && ['draft', 'approved'].includes(r.status) && (
        <Button danger loading={deactivate.isPending} onClick={onDeactivate} style={{ marginTop: 12 }}>Деактивировать анкету</Button>
      )}
    </div>
  );
}

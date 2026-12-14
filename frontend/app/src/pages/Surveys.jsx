import WithdrawalActions from '../components/WithdrawalActions';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import dayjs from 'dayjs';
import { Alert, App, Button, Card, Checkbox, Skeleton } from 'antd';
import { EditOutlined, CheckCircleOutlined } from '@ant-design/icons';
import { useSession } from '../session/SessionContext';
import {
  useSaveSurveyResponse, useSurvey, useSurveyList, useSurveyResponses,
} from '../api/queries';
import { PageHead } from '../components/common';
import { SurveyForm, ToneChip, consentLabel, isAnswered } from '../components/SurveyQuestions';

const ORDER = ['daily', 'weekly', 'monthly'];
const TAB_NAMES = { daily: 'День', weekly: 'Неделя', monthly: 'Месяц' };
const fmtDate = (d) => d.format('YYYY-MM-DD');

function currentPeriod(cadence, t) {
  if (cadence === 'daily') return { start: fmtDate(t), label: t.format('D MMMM') };
  if (cadence === 'weekly') {
    const s = t.startOf('isoWeek');
    const e = s.add(6, 'day');
    return { start: fmtDate(s), label: `${s.format('D MMM')} – ${e.format('D MMM')}` };
  }
  return { start: fmtDate(t.startOf('month')), label: t.format('MMMM') };
}

const BADGE = {
  draft: ['черновик', 'tab-badge--draft'],
  approved: ['отправлена', 'tab-badge--done'],
  none: ['не заполнена', 'tab-badge--none'],
};

export default function Surveys() {
  const { school, teacherId } = useSession();
  const { message } = App.useApp();
  const list = useSurveyList(school?.id);
  const today = dayjs(list.data?.[0]?.available_on);
  const monthStart = fmtDate(today.startOf('month').isBefore(today.startOf('isoWeek')) ? today.startOf('month') : today.startOf('isoWeek'));
  const recent = useSurveyResponses(school?.id, { dateFrom: monthStart, dateTo: fmtDate(today), teacherId, pageSize: 100 }, { enabled: Boolean(teacherId && list.data) });
  const save = useSaveSurveyResponse(school?.id);

  const tabs = useMemo(() => {
    const surveys = (list.data ?? []).filter((s) => s.is_current !== false);
    return ORDER.map((c) => surveys.find((s) => s.cadence === c)).filter(Boolean).map((s) => {
      const p = currentPeriod(s.cadence, dayjs(s.available_on));
      const resp = recent.data?.items.find((r) => r.teacher_id === teacherId && r.survey_code === s.code && r.period_start === p.start && ['draft', 'approved'].includes(r.status)) ?? null;
      return { ...s, period: p, response: resp };
    });
  }, [list.data, recent.data, teacherId]);

  const [code, setCode] = useState(null);
  const tab = tabs.find((t) => t.code === code) ?? tabs[0];
  const response = recent.data && !recent.isPlaceholderData ? tab?.response ?? null : undefined;
  const survey = useSurvey(school?.id, tab?.code, response?.survey_version);

  const [answers, setAnswers] = useState({});
  const [consent, setConsent] = useState(false);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (response === undefined) return;
    setAnswers(response?.answers ?? {});
    setConsent(false);
    setEditing(!response);
  }, [tab?.code, tab?.period.start, response === undefined, response?.id, response?.lock_version, response?.status]);

  const questions = survey.data?.questions ?? [];
  const missing = questions.filter((q) => q.required && !isAnswered(answers[q.id]));
  const approved = response?.status === 'approved';
  const readOnly = approved || (response && !editing);
  const hasConsent = response ? response.consent_given === true : consent;

  const submit = async (send) => {
    if (missing.length) {
      message.warning(`Ответьте на обязательные вопросы — осталось ${missing.length}`);
      return;
    }
    if (!hasConsent && (send || !response)) {
      message.warning(response ? 'Нельзя отправить анкету без согласия на обработку ответов.' : 'Отметьте согласие на обработку ответов');
      return;
    }
    const clean = Object.fromEntries(Object.entries(answers).filter(([, v]) => isAnswered(v)));
    try {
      await save.mutateAsync({
        responseId: response?.id, surveyCode: tab.code, surveyVersion: survey.data.version, answers: readOnly ? undefined : clean, submit: send,
      });
      if (!send) setEditing(false);
      message.success(send ? 'Спасибо! Анкета отправлена' : 'Черновик сохранён');
    } catch (e) {
      message.error(e.message);
    }
  };

  if (!teacherId) {
    return (
      <div className="page page--narrow">
        <PageHead title="Анкеты" />
        <Alert type="warning" showIcon message="Учётная запись не связана с профилем педагога в этой школе" />
      </div>
    );
  }

  if (list.isError || recent.isError || survey.isError || list.isPaused) {
    return <div className="page"><Alert type="error" showIcon message="Не удалось загрузить анкеты"
      action={<Button onClick={() => [list, recent, survey].filter((q) => q.isError || q.isPaused).forEach((q) => q.refetch())}>Повторить</Button>} /></div>;
  }
  if (list.isSuccess && !tab) {
    return <div className="page"><Alert type="info" message="Сегодня нет доступных анкет" /></div>;
  }

  const loading = list.isPending || response === undefined || survey.isPending;

  return (
    <div className="page page--surveys">
      <PageHead title="Анкеты" sub="Доступные сегодня анкеты" />
      <div className="surveys-grid">
      <div className="surveys-side">

      {list.isPending ? <Skeleton.Input active block style={{ height: 76, marginBottom: 12 }} /> : (
        <div className="survey-tabs" role="tablist" aria-label="Анкета">
          {tabs.map((t) => {
            const [label, cls] = BADGE[t.response?.status ?? 'none'];
            const on = t.code === tab?.code;
            return (
              <button key={t.code} type="button" role="tab" aria-selected={on} className={`survey-tab${on ? ' survey-tab--on' : ''}`} onClick={() => setCode(t.code)}>
                <span className="survey-tab-name">{TAB_NAMES[t.cadence]}</span>
                <span className="survey-tab-period">{t.period.label}</span>
                <span className={`tab-badge ${recent.data ? cls : 'tab-badge--none'}`}>{recent.data ? label : '…'}</span>
              </button>
            );
          })}
        </div>
      )}

      {!loading && (
        <>
          {response?.status === 'draft' && (
            <div className="survey-banner">
              <EditOutlined aria-hidden />
              <div>
                <b>Черновик сохранён {dayjs(response.updated_at).format('D MMMM в HH:mm')}</b>
                <div className="muted">Исправить и отправить черновик можно до конца сегодняшнего дня.</div>
              </div>
            </div>
          )}
          {approved && (
            <div className="survey-banner survey-banner--done">
              <CheckCircleOutlined aria-hidden />
              <div>
                <b>Анкета отправлена {dayjs(response.approved_at).format('D MMMM в HH:mm')}</b>
                <div>Следующая — {tab.cadence === 'daily' ? 'завтра' : tab.cadence === 'weekly' ? 'в следующую пятницу' : 'в последнюю пятницу следующего месяца'}. <Link to={`/history/${response.id}`}>Посмотреть ответы</Link></div>
                {response.text_analyses?.length > 0 && (
                  <div className="survey-banner-tone">Тон вашего комментария: <ToneChip analyses={response.text_analyses} /></div>
                )}
              </div>
            </div>
          )}
          <WithdrawalActions response={response} disabled={save.isPending} />
        </>
      )}
      <Link to="/history" className="history-link history-link--side">
        <span>Мои прошлые анкеты</span>
        <span>История →</span>
      </Link>
      </div>

      <div className="surveys-main">
      {loading ? <Card><Skeleton active paragraph={{ rows: 10 }} /></Card> : (
        <>

          <Card styles={{ body: { padding: '4px 16px 16px' } }}>
            <div className="survey-title">
              <h2>{survey.data.title}</h2>
              <span className="muted">~{survey.data.estimated_minutes} мин</span>
            </div>
            <SurveyForm
              questions={questions}
              answers={answers}
              disabled={readOnly}
              onChange={(id, v) => setAnswers((a) => ({ ...a, [id]: v }))}
            />
          </Card>

          {!approved && (
            <>
              <div className="consent-box">
                <Checkbox checked={hasConsent} disabled={Boolean(response)} onChange={(e) => setConsent(e.target.checked)}>
                  {response
                    ? <>Согласие на обработку ответов {consentLabel(response)}.</>
                    : <><b>Согласен на обработку ответов.</b> Участие добровольное. Руководство видит только числовые оценки, без вашего текста. Это не оценка работы и не диагноз.</>}
                </Checkbox>
              </div>
              {response && !hasConsent && (
                <Alert type="warning" showIcon message="Нельзя отправить анкету без согласия на обработку ответов." />
              )}
              {readOnly ? (
                <div className="form-actions">
                  <Button size="large" icon={<EditOutlined />} onClick={() => setEditing(true)}>Исправить</Button>
                  <Button size="large" type="primary" disabled={!hasConsent} loading={save.isPending} onClick={() => submit(true)}>Отправить</Button>
                </div>
              ) : (
                <div className="form-actions">
                  <Button size="large" disabled={save.isPending} loading={save.isPending && !save.variables?.submit} onClick={() => submit(false)}>
                    Сохранить черновик
                  </Button>
                  <Button size="large" type="primary" disabled={save.isPending || !hasConsent} loading={save.isPending && save.variables?.submit} onClick={() => submit(true)}>
                    Отправить
                  </Button>
                </div>
              )}
              <div className="muted" style={{ fontSize: 13, textAlign: 'center', marginTop: 8 }}>
                Одна анкета за период. Отправленную изменить нельзя.
              </div>
            </>
          )}
        </>
      )}

      </div>
      </div>
    </div>
  );
}

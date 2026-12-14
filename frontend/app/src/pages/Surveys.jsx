import { useSyncExternalStore } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { Alert, App, Button, Card, Checkbox, Skeleton } from 'antd';
import { CheckCircleOutlined, EditOutlined } from '@ant-design/icons';
import { surveysApi } from '../api/endpoints';
import { useSurvey, useSurveyList } from '../api/queries';
import { PageHead } from '../components/common';
import WithdrawalActions from '../components/WithdrawalActions';
import { consentLabel, SurveyForm, ToneChip, isAnswered, isQuestionAnswered, questionId } from '../components/SurveyQuestions';
import { useSession } from '../session/SessionContext';
import {
  getSurveyDraft, dropSurveyDraft, subscribeToSurveyDrafts, surveyDraftKey, updateSurveyDraft,
} from '../surveys/drafts';
import { persistSurvey } from '../surveys/save';
import '../surveys/surveys.css';

const ORDER = ['daily', 'weekly', 'monthly'];
const TAB_NAMES = { daily: 'День', weekly: 'Неделя', monthly: 'Месяц' };
const fmtDate = (d) => d.format('YYYY-MM-DD');
const normalizeAnswer = (question, value) => question.type === 'long_text' && typeof value === 'string' ? value.trim() : value;

function currentPeriod(now, cadence) {
  if (cadence === 'daily') return { start: fmtDate(now), label: now.format('D MMMM') };
  if (cadence === 'weekly') {
    const start = now.startOf('isoWeek');
    const end = start.add(6, 'day');
    return { start: fmtDate(start), label: `${start.format('D MMM')} – ${end.format('D MMM')}` };
  }
  return { start: fmtDate(now.startOf('month')), label: now.format('MMMM') };
}

const BADGE = {
  local: ['в этой вкладке', 'tab-badge--draft'],
  draft: ['в профиле', 'tab-badge--draft'],
  approved: ['отправлена', 'tab-badge--done'],
  none: ['не заполнена', 'tab-badge--none'],
};

function findActiveResponse(items, teacherId, tab) {
  return items.find((r) => r.teacher_id === teacherId && r.survey_code === tab.code && r.cadence === tab.cadence
    && r.period_start === tab.period.start && ['draft', 'approved'].includes(r.status));
}

async function activeResponses(schoolId, params, signal) {
  const lists = await Promise.all(['draft', 'approved'].map((status) => surveysApi.responses(schoolId, { ...params, status }, { signal })));
  return lists.flatMap((data) => data.items);
}

function focusQuestion(code, draftKey) {
  const field = document.getElementById(questionId(code));
  if (field?.closest('[data-survey-key]')?.dataset.surveyKey !== draftKey) return;
  field?.scrollIntoView({ block: 'center' });
  const focusTarget = field?.querySelector('input:checked, textarea') ?? field?.querySelector('input, button');
  (focusTarget ?? field)?.focus({ preventScroll: true });
}

export default function Surveys() {
  const { school, teacherId, user } = useSession();
  const schoolId = school?.id;
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const list = useSurveyList(schoolId);
  const now = dayjs(list.data?.[0]?.available_on);
  const startOfMonth = now.startOf('month');
  const startOfWeek = now.startOf('isoWeek');
  const recentParams = {
    teacherId, dateFrom: fmtDate(startOfMonth.isBefore(startOfWeek) ? startOfMonth : startOfWeek),
    dateTo: fmtDate(now), pageSize: 100,
  };
  const recentKey = ['schools', schoolId, 'survey-responses', 'current', recentParams];
  const recent = useQuery({
    queryKey: recentKey,
    queryFn: ({ signal }) => activeResponses(schoolId, recentParams, signal),
    enabled: Boolean(schoolId && teacherId && list.data?.length),
  });
  const usableRecent = recent.data;
  const tabs = ORDER.map((cadence) => list.data?.find((s) => s.cadence === cadence && s.is_current !== false))
    .filter(Boolean).map((s) => {
      const period = currentPeriod(dayjs(s.available_on), s.cadence);
      const response = findActiveResponse(usableRecent ?? [], teacherId, { code: s.code, cadence: s.cadence, period });
      const code = response?.survey_code ?? s.code;
      const version = response?.survey_version ?? s.version;
      return { ...s, code, version, period, response, key: surveyDraftKey(user?.id, schoolId, teacherId, code, period.start, version) };
    });
  const tab = tabs.find((item) => item.code === params.get('survey')) ?? tabs[0];
  const response = tab?.response;
  const survey = useSurvey(schoolId, usableRecent ? tab?.code : undefined, tab?.version);
  const local = useSyncExternalStore(subscribeToSurveyDrafts, () => getSurveyDraft(tab?.key));
  const questions = survey.data?.questions ?? [];
  const answers = { ...(response?.answers ?? {}), ...local.values };
  const required = questions.filter((q) => q.required);
  const missing = required.filter((q) => !isQuestionAnswered(q, answers[q.id]));
  const answered = required.length - missing.length;
  const localChanges = Object.keys(local.values).length > 0 || local.consent !== undefined;
  const approved = response?.status === 'approved';
  const unsynced = approved && questions.some((q) => Object.hasOwn(local.values, q.id)
    && normalizeAnswer(q, local.values[q.id]) !== response.answers[q.id]);
  const hasConsent = response ? response.consent_given : Boolean(local.consent);
  const readOnly = approved || (response && !local.editing && !localChanges);
  const pending = Boolean(local.operation);

  const changeAnswer = (id, value) => {
    const values = { ...getSurveyDraft(tab.key).values };
    if (Object.is(value, response?.answers?.[id])) delete values[id];
    else values[id] = value;
    updateSurveyDraft(tab.key, { values });
  };

  const submit = async (send) => {
    if (getSurveyDraft(tab.key).operation) return;
    if (Date.parse(tab.available_until) <= Date.now()) {
      message.warning('Период анкеты завершился. Обновляем список доступных анкет.');
      list.refetch();
      return;
    }
    if (missing.length) {
      if (send) {
        message.warning('Ответьте на обязательные вопросы');
        focusQuestion(missing[0].id, tab.key);
      } else {
        message.success('Черновик остался в этой вкладке');
      }
      return;
    }

    const invalid = questions.find((q) => isAnswered(answers[q.id]) && !isQuestionAnswered(q, answers[q.id]));
    if (invalid) {
      message.warning(`Введите не менее ${invalid.min_length} символов или очистите необязательный ответ`);
      focusQuestion(invalid.id, tab.key);
      return;
    }
    if (!hasConsent) {
      message.warning('Подтвердите согласие на обработку ответов');
      document.getElementById('mera-survey-consent')?.focus();
      return;
    }

    const clean = (values) => Object.fromEntries(questions.filter((q) => isAnswered(values[q.id]))
      .map((q) => [q.id, normalizeAnswer(q, values[q.id])]));
    const operation = Symbol();
    updateSurveyDraft(tab.key, { operation, sending: send });
    const active = () => getSurveyDraft(tab.key).operation === operation;
    const remember = async (item) => {
      await qc.cancelQueries({ queryKey: recentKey, exact: true });
      if (!active()) return;
      qc.setQueryData(recentKey, (data = []) => [item, ...data.filter((r) => r.id !== item.id)]);
    };

    try {
      await qc.cancelQueries({ queryKey: recentKey, exact: true });
      if (!active()) return;
      let saved = response;
      let outgoingAnswers = answers;
      if (local.retryCheck) {
        const latest = await activeResponses(schoolId, recentParams);
        if (!active()) return;
        qc.setQueryData(recentKey, latest);
        saved = findActiveResponse(latest, teacherId, tab);
        if (saved && saved.id === response?.id) outgoingAnswers = { ...saved.answers, ...local.values };
      }

      const { removedAnswer } = await persistSurvey({
        api: surveysApi, schoolId, template: tab, answers: clean(outgoingAnswers), saved, send, active, remember,
      });
      if (!active()) return;
      if (removedAnswer) {
        message.warning('Сохранённый в профиле ответ можно заменить, но нельзя очистить');
        focusQuestion(removedAnswer, tab.key);
        return;
      }

      dropSurveyDraft(tab.key);
      message.success(send ? 'Анкета отправлена' : 'Черновик сохранён в профиле');
      qc.invalidateQueries({ queryKey: ['schools', schoolId, 'survey-responses'] });
      if (send) qc.invalidateQueries({ queryKey: ['schools', schoolId, 'analytics'] });
    } catch (e) {
      if (!active()) return;
      updateSurveyDraft(tab.key, { retryCheck: true });
      message.error(e?.message === 'Failed to fetch'
        ? 'Связь с сервером прервалась. Ответы остались в этой вкладке.'
        : e.message);
    } finally {
      if (active()) updateSurveyDraft(tab.key, { operation: null, sending: false });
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

  const dataError = [list, recent, survey].find((query) => query.isError && !query.data);
  const loading = list.isPending || (tab && !usableRecent) || (tab && survey.isPending);

  return (
    <div className="page page--surveys">
      <PageHead title="Анкеты" sub="Доступные сегодня анкеты" />
      <div className="surveys-grid">
        <div className="surveys-side">
          {list.isPending ? <Skeleton.Input active block style={{ height: 76, marginBottom: 12 }} /> : (
            <div className="survey-tabs" role="group" aria-label="Период анкеты">
              {tabs.map((t) => {
                const draft = getSurveyDraft(t.key);
                const hasLocal = Object.keys(draft.values).length > 0 || draft.consent !== undefined;
                const [label, cls] = BADGE[t.response?.status === 'approved' ? 'approved' : hasLocal ? 'local' : t.response?.status ?? 'none'];
                const on = t.key === tab?.key;
                return (
                  <button key={t.key} type="button" aria-pressed={on} className={`survey-tab${on ? ' survey-tab--on' : ''}`}
                    onClick={() => setParams({ survey: t.code }, { replace: true })}>
                    <span className="survey-tab-name">{TAB_NAMES[t.cadence]}</span>
                    <span className="survey-tab-period">{t.period.label}</span>
                    <span className={`tab-badge ${usableRecent ? cls : 'tab-badge--none'}`}>{usableRecent ? label : '…'}</span>
                  </button>
                );
              })}
            </div>
          )}

          {!loading && response?.status === 'draft' && (
            <div className="survey-banner">
              <EditOutlined aria-hidden />
              <div>
                <b>Черновик в профиле</b>
                <div className="muted">Сохранён {dayjs(response.updated_at).format('D MMMM в HH:mm')}</div>
              </div>
            </div>
          )}
          {!loading && approved && (
            <div className="survey-banner survey-banner--done">
              <CheckCircleOutlined aria-hidden />
              <div>
                <b>Анкета отправлена {dayjs(response.approved_at).format('D MMMM в HH:mm')}</b>
                <div><Link to={`/history/${response.id}`}>Посмотреть ответы</Link></div>
                {response.text_analyses?.length > 0 && (
                  <div className="survey-banner-tone">Тон комментария <ToneChip analyses={response.text_analyses} /></div>
                )}
              </div>
            </div>
          )}
          <Link to="/history" className="history-link mera-survey-history">История анкет</Link>
        </div>

        <div className="surveys-main">
          {dataError ? <Alert type="error" showIcon message="Не удалось загрузить анкету" description={dataError.error.message}
            action={<Button size="small" onClick={() => dataError.refetch()}>Повторить</Button>} />
          : loading ? <Card><Skeleton active paragraph={{ rows: 8 }} /></Card>
          : !tab ? <Alert type="info" showIcon message="Сегодня нет доступных анкет" />
          : (
            <>
              <Card data-survey-key={tab.key} styles={{ body: { padding: '4px 16px 16px' } }}>
                <div className="survey-title">
                  <h2>{survey.data.title}</h2>
                  <span className="muted">~{survey.data.estimated_minutes} мин</span>
                </div>
                {!approved && required.length > 0 && (
                  <div className="mera-survey-progress">
                    <div className="mera-survey-progress-copy">
                      <span id="mera-survey-progress">Обязательные ответы <b>{answered} из {required.length}</b></span>
                      {!readOnly && missing.length > 0 && (
                        <Button type="link" size="small" disabled={pending} onClick={() => focusQuestion(missing[0].id, tab.key)}>К первому пропуску</Button>
                      )}
                    </div>
                    <progress aria-labelledby="mera-survey-progress" value={answered} max={required.length} />
                  </div>
                )}
                {unsynced && (
                  <Alert type="info" showIcon message="Несохранённые правки остались в этой вкладке"
                    action={<Button size="small" onClick={() => updateSurveyDraft(tab.key, { showingUnsynced: !local.showingUnsynced })}>
                      {local.showingUnsynced ? 'Показать отправленные ответы' : 'Показать правки'}
                    </Button>} />
                )}
                <SurveyForm key={tab.key} questions={questions} answers={approved && !local.showingUnsynced ? response.answers : answers}
                  disabled={readOnly || pending} onChange={changeAnswer} />
              </Card>

              {response && <WithdrawalActions response={response} disabled={pending} />}
              {!approved && (
                <>
                  <div className="consent-box">
                    <Checkbox
                      id="mera-survey-consent"
                      checked={hasConsent}
                      disabled={Boolean(response) || pending}
                      onChange={(e) => updateSurveyDraft(tab.key, { consent: e.target.checked || undefined })}
                    >
                      {response
                        ? <>Согласие на обработку ответов {consentLabel(response)}.</>
                        : <><b>Согласен на обработку ответов.</b> Участие добровольное.</>}
                    </Checkbox>
                  </div>
                  {response && !hasConsent && <Alert type="warning" message="Для отправки анкеты нужно согласие на обработку ответов." />}
                  <div className="form-actions mera-survey-actions">
                    {readOnly ? (
                      <Button size="large" icon={<EditOutlined />} disabled={pending}
                        onClick={() => updateSurveyDraft(tab.key, { editing: true })}>Исправить</Button>
                    ) : (
                      <Button size="large" disabled={pending || (!localChanges && !response)} loading={pending && !local.sending}
                        onClick={() => submit(false)}>{missing.length ? 'Оставить в этой вкладке' : 'Сохранить черновик'}</Button>
                    )}
                    <Button size="large" type="primary" disabled={pending || !hasConsent} loading={pending && local.sending} onClick={() => submit(true)}>Отправить</Button>
                  </div>
                  <p className="mera-survey-storage">
                    {localChanges || (!response && missing.length > 0)
                      ? 'Правки остаются в этой вкладке при переходах внутри приложения. Обновление страницы, закрытие вкладки или выход из профиля очищают их.'
                      : 'Полный черновик можно сохранить в профиле. После отправки ответы изменить нельзя.'}
                  </p>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

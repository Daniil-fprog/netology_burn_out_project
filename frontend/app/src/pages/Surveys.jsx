import { useEffect, useSyncExternalStore } from 'react';
import { Link, useBlocker, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { Alert, App, Button, Card, Checkbox, Modal, Skeleton } from 'antd';
import { CheckCircleOutlined, EditOutlined } from '@ant-design/icons';
import { surveysApi } from '../api/endpoints';
import { useSurvey, useSurveyList } from '../api/queries';
import { PageHead } from '../components/common';
import WithdrawalActions from '../components/WithdrawalActions';
import { consentLabel, SurveyForm, isAnswered, isQuestionAnswered, questionId } from '../components/SurveyQuestions';
import { useSession } from '../session/SessionContext';
import {
  getSurveyDraft, dropSurveyDraft, subscribeToSurveyDrafts, surveyDraftKey, updateSurveyDraft,
} from '../surveys/drafts';
import { persistSurvey } from '../surveys/save';
import { surveySteps } from '../surveys/steps';
import '../surveys/surveys.css';

const ORDER = ['daily', 'weekly', 'monthly'];
const TAB_NAMES = { daily: 'День', weekly: 'Неделя', monthly: 'Месяц' };
const fmtDate = (d) => d.format('YYYY-MM-DD');
const normalizeAnswer = (question, value) => question.type === 'long_text' && typeof value === 'string' ? value.trim() : value;

function upcoming(now) {
  const friday = now.add((5 - now.day() + 6) % 7 + 1, 'day');
  let lastFriday = friday;
  while (lastFriday.add(7, 'day').month() === friday.month()) lastFriday = lastFriday.add(7, 'day');
  return { friday, lastFriday };
}

function CompletedSurvey({ response, now, title, pending }) {
  const { friday, lastFriday } = upcoming(now);
  return (
    <Card className="survey-completed">
      <CheckCircleOutlined aria-hidden />
      <h2>Спасибо за ответы!</h2>
      <p>{title} · отправлено {dayjs(response.approved_at).format('D MMMM в HH:mm')}</p>
      <Link className="survey-view-link" to={`/history/${response.id}`}>Посмотреть ответы</Link>
      <div className="survey-upcoming">
        <h3>Следующие анкеты</h3>
        <div>Ежедневная <b>{now.add(1, 'day').format('D MMMM')}</b></div>
        <div>Еженедельная <b>{friday.format('D MMMM')}</b></div>
        <div>Ежемесячная <b>{lastFriday.format('D MMMM')}</b></div>
      </div>
      <details>
        <summary>Управление анкетой и согласием</summary>
        <WithdrawalActions response={response} disabled={pending} />
      </details>
    </Card>
  );
}

function SurveyHelp() {
  return (
    <details className="survey-help">
      <summary>Когда заполнять и кто увидит ответы?</summary>
      <p>Ежедневная анкета доступна каждый день, еженедельная — по пятницам, ежемесячная — в последнюю пятницу месяца.</p>
      <p>Руководители с доступом к отчётам могут видеть оценки и выбранные варианты. Текст комментариев к анкете и оценка их тона в этих отчётах скрыты.</p>
    </details>
  );
}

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
  draft: ['черновик', 'tab-badge--draft'],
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
  const dirty = tabs.some((item) => {
    const draft = getSurveyDraft(item.key);
    return Boolean(draft.operation || (item.response?.status !== 'approved' && Object.keys(draft.values).length));
  });
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !school?.archived && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const steps = surveySteps(questions, tab?.cadence);
  const canSwitch = !readOnly && steps.length > 1;
  const stepped = canSwitch && !local.showAll;
  const step = Math.min(local.step ?? 0, steps.length - 1);
  const last = !stepped || step === steps.length - 1;
  const goTo = (index, target) => {
    updateSurveyDraft(tab.key, { step: index });
    requestAnimationFrame(() => {
      if (target) focusQuestion(target, tab.key);
      else document.getElementById('survey-step-heading')?.focus();
    });
  };
  const reveal = (id) => {
    if (stepped) goTo(steps.findIndex((group) => group.items.some((q) => q.id === id)), id);
    else focusQuestion(id, tab.key);
  };
  const next = () => {
    const empty = steps[step].items.find((q) => q.required && !isQuestionAnswered(q, answers[q.id]));
    if (empty) {
      message.warning('Ответьте на обязательный вопрос, чтобы продолжить');
      reveal(empty.id);
    } else goTo(step + 1);
  };

  const changeAnswer = (id, value) => {
    const values = { ...getSurveyDraft(tab.key).values };
    if (Object.is(value, response?.answers?.[id])) delete values[id];
    else values[id] = value;
    updateSurveyDraft(tab.key, { values, restored: false, expires: Date.parse(tab.available_until) || Date.now() + 86400000 });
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
        reveal(missing[0].id);
      } else {
        message.success('Черновик остался в этой вкладке');
      }
      return;
    }

    const invalid = questions.find((q) => isAnswered(answers[q.id]) && !isQuestionAnswered(q, answers[q.id]));
    if (invalid) {
      message.warning(`Введите не менее ${invalid.min_length} символов или очистите необязательный ответ`);
      reveal(invalid.id);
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
        reveal(removedAnswer);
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
      <PageHead title="Анкеты" extra={<Link to="/history" className="survey-history-link">История анкет</Link>} />
      <Modal title="Выйти из анкеты?" open={blocker.state === 'blocked'} okText="Перейти" cancelText="Остаться"
        onOk={() => blocker.proceed?.()} onCancel={() => blocker.reset?.()}>
        {pending ? 'Сохранение ещё не закончено.' : 'Ответы ещё не отправлены. Продолжить заполнение можно в этой вкладке, пока анкета доступна.'}
      </Modal>
      {(list.isPending || list.data?.length > 0) && <SurveyHelp />}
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
        </div>

        <div className="surveys-main">
          {dataError ? <Alert type="error" showIcon message="Не удалось загрузить анкету" description={dataError.error.message}
            action={<Button size="small" onClick={() => dataError.refetch()}>Повторить</Button>} />
          : loading ? <Card><Skeleton active paragraph={{ rows: 8 }} /></Card>
          : !tab ? <Alert type="info" showIcon message="Сегодня нет доступных анкет" />
          : approved && !unsynced ? <CompletedSurvey response={response} title={survey.data.title} now={now} pending={pending} />
          : (
            <>
              <Card data-survey-key={tab.key} styles={{ body: { padding: '4px 16px 16px' } }}>
                <div className="survey-title">
                  <h2>{survey.data.title}</h2>
                  {canSwitch ? <Button type="link" size="small" disabled={pending}
                    onClick={() => updateSurveyDraft(tab.key, { showAll: !local.showAll })}>
                    {stepped ? 'Все вопросы' : 'По шагам'}
                  </Button> : <span className="muted">~{survey.data.estimated_minutes} мин</span>}
                </div>
                {!approved && !readOnly && <>
                  <p className="survey-privacy">Руководители видят оценки и выбранные варианты. Текст комментария и его тон видите только вы.</p>
                  {local.restored && <Alert type="info" showIcon message="Восстановили ответы из этой вкладки. Проверьте их перед отправкой." />}
                  {local.storageError && <Alert type="warning" showIcon message="Браузер не сохранил черновик. При обновлении страницы ответы пропадут." />}
                </>}
                {!approved && required.length > 0 && (
                  <div className="mera-survey-progress">
                    <div className="mera-survey-progress-copy">
                      <span id="mera-survey-progress">{stepped && `Шаг ${step + 1} из ${steps.length} · `}Ответы <b>{answered} из {required.length}</b></span>
                      {!readOnly && last && missing.length > 0 && (
                        <Button type="link" size="small" disabled={pending} onClick={() => reveal(missing[0].id)}>К первому пропуску</Button>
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
                {((localChanges && !approved) || unsynced) && <Button type="link" size="small" disabled={pending} onClick={() => {
                  if (window.confirm('Убрать несохранённые ответы этой анкеты? Данные в профиле останутся без изменений.')) dropSurveyDraft(tab.key);
                }}>Сбросить правки в этой вкладке</Button>}
                {stepped && <h3 id="survey-step-heading" tabIndex={-1}>{steps[step].title}</h3>}
                <SurveyForm key={tab.key} questions={stepped ? steps[step].items : questions} answers={approved && !local.showingUnsynced ? response.answers : answers}
                  disabled={readOnly || pending} onChange={changeAnswer} />
              </Card>


              {!approved && (
                <>
                  {last && <div className="consent-box">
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
                  </div>}
                  {last && response && !hasConsent && <Alert type="warning" message="Для отправки анкеты нужно согласие на обработку ответов." />}
                  <div className="form-actions mera-survey-actions">
                    {stepped && step > 0 && <Button size="large" disabled={pending} onClick={() => goTo(step - 1)}>Назад</Button>}
                    {!last ? <Button size="large" type="primary" disabled={pending} onClick={next}>Далее</Button> : readOnly ? (
                      <Button size="large" icon={<EditOutlined />} disabled={pending}
                        onClick={() => updateSurveyDraft(tab.key, { editing: true })}>Исправить</Button>
                    ) : (
                      <Button size="large" disabled={pending || (!localChanges && !response)} loading={pending && !local.sending}
                        onClick={() => submit(false)}>{missing.length ? 'Оставить в этой вкладке' : 'Сохранить черновик'}</Button>
                    )}
                    {last && <Button size="large" type="primary" disabled={pending || !hasConsent} loading={pending && local.sending} onClick={() => submit(true)}>Отправить</Button>}
                  </div>
                  <p className="mera-survey-storage">
                    {localChanges || (!response && missing.length > 0)
                      ? local.storageError ? 'Ответы пока только на этой странице.' : 'Ответы сохраняются в этой вкладке до её закрытия, выхода из аккаунта или конца периода. Полный черновик можно сохранить в профиле на последнем шаге.'
                      : 'Полный черновик можно сохранить в профиле. После отправки ответы изменить нельзя.'}
                  </p>
                </>
              )}
              {response && (approved || response.consent_given) && <details className="survey-consent-settings">
                <summary>Управление согласием</summary>
                <WithdrawalActions response={response} disabled={pending} />
              </details>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

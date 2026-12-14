export async function persistSurvey({ api, schoolId, template, answers, saved, send, active, remember }) {
  if (!active()) return {};
  if (Date.parse(template.available_until) <= Date.now()) {
    throw new Error('Период анкеты завершился. Обновите список анкет.');
  }

  if (saved && (saved.survey_code !== template.code || saved.survey_version !== template.version)) {
    throw new Error('В профиле сохранена другая версия анкеты за этот период');
  }

  if (saved?.status === 'approved') {
    const actual = saved.answers;
    const identical = Object.keys(actual).length === Object.keys(answers).length
      && Object.entries(answers).every(([id, value]) => value === actual[id]);
    if (send && identical) return {};
    throw new Error('Анкета за этот период уже отправлена. Правки остались только в этой вкладке.');
  }

  if (saved) {
    const removedAnswer = Object.keys(saved.answers).find((id) => !Object.hasOwn(answers, id));
    if (removedAnswer) return { removedAnswer };

    const changes = Object.fromEntries(Object.entries(answers).filter(([id, value]) => value !== saved.answers[id]));
    if (Object.keys(changes).length) {
      saved = await api.correct(schoolId, saved.id, { description: 'Правка черновика', answers: changes });
    }
  } else {
    saved = await api.create(schoolId, {
      survey_code: template.code,
      survey_version: template.version,
      source: 'web_form',
      consent_given: true,
      answers,
    });
  }

  if (!active()) return {};
  if (template.period?.start && saved.period_start !== template.period.start) {
    throw new Error('Сервер сохранил черновик за другой период. Проверьте дату в истории перед отправкой.');
  }
  await remember(saved);
  if (send && active()) {
    const approved = await api.setStatus(schoolId, saved.id, 'approved');
    if (active()) await remember(approved);
  }
  return {};
}

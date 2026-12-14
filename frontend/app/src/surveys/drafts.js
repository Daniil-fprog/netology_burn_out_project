const drafts = new Map();
const listeners = new Set();
const EMPTY_DRAFT = Object.freeze({ values: Object.freeze({}) });
const STORAGE = 'mera:survey-drafts:v1';

function restore() {
  try {
    const entries = JSON.parse(sessionStorage.getItem(STORAGE) ?? '[]');
    for (const [key, item] of entries) {
      if (typeof key !== 'string' || !item?.values || typeof item.values !== 'object' || Array.isArray(item.values)
        || !Number.isFinite(item.expires) || item.expires <= Date.now()) continue;
      drafts.set(key, {
        values: item.values, step: Number.isInteger(item.step) && item.step >= 0 ? item.step : 0,
        showAll: Boolean(item.showAll), editing: true, retryCheck: true, restored: true, expires: item.expires,
      });
    }
  } catch {}
}

restore();

function persist() {
  try {
    const data = [];
    for (const [key, draft] of drafts) {
      if (!Object.keys(draft.values).length || draft.expires <= Date.now()) continue;
      const { values, step, showAll, expires } = draft;
      // после восстановления согласие и отправку нужно подтвердить заново
      data.push([key, { values, step, showAll, expires }]);
    }
    if (data.length) sessionStorage.setItem(STORAGE, JSON.stringify(data));
    else sessionStorage.removeItem(STORAGE);
    return true;
  } catch {
    try { sessionStorage.removeItem(STORAGE); } catch {}
    return false;
  }
}

export function hasSurveyChanges() {
  return [...drafts.values()].some((d) => d.expires > Date.now() && Object.keys(d.values).length > 0);
}

function notify() {
  listeners.forEach((listener) => listener());
}

export function surveyDraftKey(userId, schoolId, teacherId, code, period, version) {
  return JSON.stringify([userId, schoolId, teacherId, code, period, version]);
}

export function getSurveyDraft(key) {
  return drafts.get(key) ?? EMPTY_DRAFT;
}

export function subscribeToSurveyDrafts(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function updateSurveyDraft(key, update) {
  const next = { expires: Date.now() + 86400000, ...getSurveyDraft(key), ...update };
  drafts.set(key, next);
  next.storageError = !persist();
  notify();
}

export function dropSurveyDraft(key) {
  if (drafts.delete(key)) {
    persist();
    notify();
  }
}

export function clearSurveyDrafts() {
  drafts.clear();
  persist();
  notify();
}

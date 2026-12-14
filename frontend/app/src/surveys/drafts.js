const drafts = new Map();
const listeners = new Set();
const EMPTY_DRAFT = Object.freeze({ values: Object.freeze({}) });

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
  drafts.set(key, { ...getSurveyDraft(key), ...update });
  notify();
}

export function dropSurveyDraft(key) {
  if (drafts.delete(key)) notify();
}

export function clearSurveyDrafts() {
  drafts.clear();
  notify();
}

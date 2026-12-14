import test from 'node:test';
import assert from 'node:assert/strict';
import { accessState, needsSetup } from './accessState.js';
import { tourSteps } from '../components/tourSteps.js';

const user = { is_active: true };
const state = (roles, schools = [], profiles = []) => accessState(user, roles, schools, profiles);

test('проверка доступа учитывает роли, привязки и архив', () => {
  assert.equal(state([]).key, 'role');
  assert.equal(state(['system_admin']).key, 'ready');
  for (const role of ['head', 'director', 'group_head']) {
    assert.equal(state([role]).key, 'school');
    assert.equal(state([role], ['a']).key, 'ready');
  }
  assert.equal(state(['teacher'], ['a']).key, 'profile');
  const teacher = [{ school_id: 'a', is_active: true }];
  assert.equal(state(['teacher'], ['b'], teacher).key, 'school');
  assert.equal(state(['teacher'], ['a'], teacher).key, 'ready');
  assert.equal(state(['teacher'], ['a'], [{ is_active: false }]).key, 'archive');
  assert.equal(needsSetup(state(undefined)), false);
  assert.equal(needsSetup(accessState({ is_active: false }, [], [], [])), false);
  assert.equal(needsSetup(accessState(user, ['teacher'], ['a'], undefined)), false);
});

test('экскурсия с учётом роли и архива ведёт только в доступные разделы', () => {
  for (const role of ['system_admin', 'director', 'head', 'group_head', 'teacher']) {
    const pages = tourSteps('full', '', role).map(({ path }) => path);
    assert.equal(pages.includes('/settings/users'), role === 'system_admin');
    assert.equal(pages.includes('/history'), role !== 'director');
    assert.equal(pages.includes('/my/workload'), role === 'teacher');
    assert.equal(pages.includes('/analytics/teachers'), role !== 'director');
    assert.ok(pages.includes('/schools') && pages.includes('/profile'));
  }
  const archive = tourSteps('full', '', 'teacher', true);
  assert.ok(!archive.some((step) => step.path.startsWith('/my/')));
  const personal = '/analytics/teachers/42';
  assert.equal(tourSteps('page', personal, 'head')[0].path, personal);
});

test('после перезагрузки восстанавливаются ответы, согласие и отправка не восстанавливаются', async () => {
  const memory = new Map();
  globalThis.sessionStorage = {
    getItem: (key) => memory.get(key), setItem: (key, value) => memory.set(key, value),
    removeItem: (key) => memory.delete(key),
  };
  try {
    const { updateSurveyDraft } = await import('../surveys/drafts.js');
    updateSurveyDraft('A', { values: { stress: 4 }, consent: true, step: 2, operation: Symbol() });
    updateSurveyDraft('B', { values: { stress: 1 }, expires: Date.now() - 1 });
    const restored = await import('../surveys/drafts.js?reload');
    assert.equal(restored.getSurveyDraft('A').values.stress, 4);
    assert.equal(restored.getSurveyDraft('A').step, 2);
    assert.equal(restored.getSurveyDraft('A').consent, undefined);
    assert.equal(restored.getSurveyDraft('A').operation, undefined);
    assert.deepEqual(restored.getSurveyDraft('B').values, {});
    restored.clearSurveyDrafts();
    assert.equal(memory.size, 0);
  } finally {
    delete globalThis.sessionStorage;
  }
});

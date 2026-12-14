const days = new Map();
const preferences = new Map();
const namespace = 'mera:journal:v1:';

export const journalKey = (...parts) => `${namespace}${JSON.stringify(parts)}`;

function validDraft(draft) {
  const editor = draft?.editor;
  const validCount = (value) => value == null || typeof value === 'string' || Number.isFinite(value);
  return (draft?.base === null || typeof draft?.base === 'string')
    && Number.isSafeInteger(draft?.revision) && draft.revision > 0
    && typeof editor?.dayType === 'string' && typeof editor.dayComment === 'string'
    && Array.isArray(editor.rows) && editor.rows.every((row) =>
      typeof row?.key === 'string' && typeof row.hourText === 'string' && typeof row.minuteText === 'string'
      && typeof row.comment === 'string' && ['school', 'home', 'other'].includes(row.place)
      && validCount(row.lessonCount) && validCount(row.lessonMinutes)
      && (!row.previousTime || (typeof row.previousTime.hourText === 'string' && typeof row.previousTime.minuteText === 'string'))
      && (row.workTypeId == null || ['string', 'number'].includes(typeof row.workTypeId)))
    && new Set(editor.rows.map((row) => row.key)).size === editor.rows.length;
}

function warnBeforeLeaving(event) {
  event.preventDefault();
  event.returnValue = true;
}

export function hasWorkloadChanges() {
  return [...days.values()].some((store) => store.snapshot().draft || store.snapshot().saving);
}

function updateWarning() {
  if (hasWorkloadChanges()) globalThis.window?.addEventListener?.('beforeunload', warnBeforeLeaving);
  else globalThis.window?.removeEventListener?.('beforeunload', warnBeforeLeaving);
}

function read(storage, key) {
  try {
    return JSON.parse(window[storage].getItem(key));
  } catch {
    return null;
  }
}

function write(storage, key, value) {
  try {
    if (value === null) window[storage].removeItem(key);
    else window[storage].setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function dayStore(key) {
  if (days.has(key)) return days.get(key);
  const saved = read('sessionStorage', key);
  const draft = validDraft(saved) ? saved : null;
  let state = { draft, restored: Boolean(draft), saving: null, stored: true };
  let retired = false;
  const listeners = new Set();
  const store = {
    subscribe(listener) {
      listeners.add(listener);
      updateWarning();
      return () => listeners.delete(listener);
    },
    snapshot: () => state,
    update(patch) {
      if (retired) return;
      const wasPending = Boolean(state.draft || state.saving);
      const changed = 'draft' in patch;
      const stored = changed ? write('sessionStorage', key, patch.draft) : state.stored;
      if (changed && !stored && patch.draft) write('sessionStorage', key, null);
      state = { ...state, ...patch, stored, restored: changed ? false : state.restored };
      if (wasPending !== Boolean(state.draft || state.saving)) updateWarning();
      listeners.forEach((listener) => listener());
    },
    clear() {
      retired = true;
      state = { draft: null, saving: null, stored: true };
      listeners.forEach((listener) => listener());
    },
  };
  days.set(key, store);
  return store;
}

export function clearWorkloadDrafts() {
  try {
    const storage = window.sessionStorage;
    for (let index = storage.length - 1; index >= 0; index -= 1) {
      const key = storage.key(index);
      if (key?.startsWith(`${namespace}["day",`)) storage.removeItem(key);
    }
  } catch {}
  const previousDays = [...days.values()];
  days.clear();
  updateWarning();
  preferences.clear();
  previousDays.forEach((store) => store.clear());
}

export function readPreferences(key) {
  const current = preferences.get(key) ?? read('localStorage', key);
  return {
    favorites: Array.isArray(current?.favorites) ? current.favorites : [],
    recent: Array.isArray(current?.recent) ? current.recent : [],
    templates: Array.isArray(current?.templates) ? current.templates.filter((template) =>
      typeof template?.name === 'string' && Array.isArray(template.rows) && template.rows.every((row) =>
        Number.isFinite(row?.hours) && row.hours > 0 && ['school', 'home', 'other'].includes(row.place))
      && (template.weekdays == null || Array.isArray(template.weekdays))) : [],
  };
}

export function writePreferences(key, value) {
  preferences.set(key, value);
  return write('localStorage', key, value);
}

const days = new Map();
const preferences = new Map();
const namespace = 'mera:journal:v1:';

export const journalKey = (...parts) => `${namespace}${JSON.stringify(parts)}`;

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
  let state = { draft: read('sessionStorage', key), saving: null, stored: true };
  let retired = false;
  const listeners = new Set();
  const store = {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    snapshot: () => state,
    update(patch) {
      if (retired) return;
      const stored = 'draft' in patch ? write('sessionStorage', key, patch.draft) : state.stored;
      state = { ...state, ...patch, stored };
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
  preferences.clear();
  previousDays.forEach((store) => store.clear());
}

export function readPreferences(key) {
  return preferences.get(key) ?? read('localStorage', key) ?? { favorites: [], recent: [], templates: [] };
}

export function writePreferences(key, value) {
  preferences.set(key, value);
  return write('localStorage', key, value);
}

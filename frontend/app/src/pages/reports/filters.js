import dayjs from 'dayjs';

export const dateKey = (date) => date.format('YYYY-MM-DD');

export function periodPresets(today = dayjs(), days = 30) {
  const start = today.startOf('month');
  return [
    ...[7, days, 90].map((count) => [`${count} дней`, today.subtract(count - 1, 'day'), today]),
    ['Этот месяц', start, today],
    ['Прошлый месяц', start.subtract(1, 'month'), start.subtract(1, 'day')],
  ];
}

export function reportRange(from, to, fallback, maxDays = Infinity) {
  const valid = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && dateKey(dayjs(value)) === value;
  if (!valid(from) || !valid(to)) return fallback;
  const start = dayjs(from);
  const end = dayjs(to);
  return start.isAfter(end) || end.isAfter(dayjs(), 'day') || end.diff(start, 'day') >= maxDays
    ? fallback : [start, end];
}

const fields = {
  surveys: ['from', 'to', 'teacher', 'status', 'survey', 'size'],
  logs: ['from', 'to', 'teacher', 'size'],
  analytics: ['from', 'to'],
};

export function filterKey(userId, schoolId, section) {
  return 'mera.reports.' + JSON.stringify([userId, schoolId, section]);
}

export function filterParams(section, params, saved) {
  const prefix = section === 'logs' ? 'logs-' : '';
  const names = fields[section].map((name) => prefix + name);
  const next = new URLSearchParams(params);
  if (!names.some((key) => params.has(key))) {
    const prior = new URLSearchParams(saved);
    for (const key of names) {
      if (prior.has(key)) next.set(key, prior.get(key));
    }
  }
  return next;
}

export function updateParams(section, params, values) {
  const prefix = section === 'logs' ? 'logs-' : '';
  const next = new URLSearchParams(params);
  const saved = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) {
    if (value) next.set(prefix + name, value);
    else next.delete(prefix + name);
  }
  for (const name of fields[section]) {
    const key = prefix + name;
    if (next.has(key)) saved.set(key, next.get(key));
  }
  return { next, saved };
}

import { summarize } from '../insights.js';

export function surveyGroups(entries, size) {
  const ordered = [...entries].sort((a, b) => a.period_start.localeCompare(b.period_start));
  const groups = [];
  for (let i = 0; i < ordered.length; i += size) groups.push(ordered.slice(i, i + size));
  return groups;
}

export function comparisonValues(rows) {
  const values = summarize(rows);
  return { ...values, days: values.days || null, responses: values.responses || null };
}

export function difference(current, before) {
  return current == null || before == null ? null : current - before;
}

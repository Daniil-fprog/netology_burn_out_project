import dayjs from 'dayjs';

export function previousRange([from, to]) {
  const count = to.startOf('day').diff(from.startOf('day'), 'day') + 1;
  return [from.subtract(count, 'day'), from.subtract(1, 'day')];
}

export function summarize(rows) {
  const logged = rows.filter((r) => r.workload?.actual_total_hours != null);
  const answers = rows.flatMap((d) => d.surveys).filter((s) => s.cadence === 'daily' && s.status === 'approved');
  const mean = (name) => {
    const values = answers.map((s) => s.answers[name]).filter(Number.isFinite);
    return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  };
  return {
    hours: logged.length ? logged.reduce((sum, r) => sum + Number(r.workload.actual_total_hours), 0) : null,
    days: logged.length,
    responses: answers.length,
    fatigue: mean('fatigue_score'),
    stress: mean('stress_score'),
  };
}

export function dailyPattern(rows) {
  const byDay = new Map();
  for (const { date, workload } of rows) {
    if (workload?.actual_total_hours == null) continue;
    const key = dayjs(date).day();
    const group = byDay.get(key) ?? { count: 0, hours: 0 };
    group.hours += Number(workload.actual_total_hours);
    group.count++;
    byDay.set(key, group);
  }
  const candidates = [...byDay].filter(([, group]) => group.count >= 2)
    .map(([day, group]) => ({ day, count: group.count, mean: group.hours / group.count }))
    .sort((a, b) => b.mean - a.mean);
  if (candidates.length < 2 || candidates[0].mean === candidates[1].mean) return null;
  return candidates[0];
}

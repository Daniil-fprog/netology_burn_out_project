import { readDuration, sumHours } from './journal.js';

const palette = ['#198578', '#db842e', '#6485ce', '#aa6cb8', '#639648', '#c75762', '#469bb5', '#b69430', '#80899a'];

export function breakdown(rows, workTypes) {
  const names = new Map(workTypes.map((type) => [type.id, type.name]));
  const groups = new Map();
  for (const row of rows) {
    const id = row.workTypeId;
    const group = groups.get(id) ?? { name: names.get(id) ?? 'Архивная работа', id, hours: 0 };
    group.hours = sumHours([group.hours, readDuration(row) ?? 0]);
    groups.set(id, group);
  }
  const parts = [...groups.values()].sort((a, b) => b.hours - a.hours);
  const total = sumHours(parts.map((part) => part.hours));
  if (!total) return [];
  let elapsed = 0;
  return parts.map((part, index) => {
    const start = elapsed;
    elapsed += part.hours / total * 100;
    const end = index === parts.length - 1 ? 100 : elapsed;
    const share = end - start;
    const color = palette[index] ?? `hsl(${(index * 137.5) % 360} 55% 46%)`;
    return { ...part, color, start, end, percent: share < 1 ? '<1%' : Math.round(share) + '%' };
  });
}

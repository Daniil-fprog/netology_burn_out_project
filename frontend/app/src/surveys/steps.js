export function surveySteps(questions, cadence) {
  const groups = [];
  for (const q of questions) {
    const scale = q.type === 'integer_scale';
    const previous = groups.at(-1);
    if (!previous || previous.scale !== scale || previous.items.length === (cadence === 'daily' ? 3 : 4)) {
      groups.push({ scale, items: [] });
    }
    groups.at(-1).items.push(q);
  }
  return groups.map(({ scale, items }, index) => ({
    items,
    title: !scale ? 'Что ещё важно' : cadence === 'daily' && index === 1
      ? 'Восстановление и контроль' : index === 0 ? 'Самочувствие' : 'Работа и восстановление',
  }));
}

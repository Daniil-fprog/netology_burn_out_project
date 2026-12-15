export function accessState(account, roles, schools, profiles) {
  if (!account.is_active) return { key: 'inactive', label: 'Неактивен' };
  if (!roles || !schools) return { key: 'unknown', label: 'Проверка доступа' };
  if (!roles.length) return { key: 'role', label: 'Нужна роль' };
  const admin = roles.includes('system_admin');
  if (!admin && !schools.length) return { key: 'school', label: 'Нужна школа' };
  if (!admin && roles.includes('teacher')) {
    if (!profiles) return { key: 'unknown', label: 'Проверка профиля' };
    if (!profiles.length) return { key: 'profile', label: 'Нужен профиль' };
    const active = profiles.find((p) => p.is_active);
    if (!active && roles.length === 1) return { key: 'archive', label: 'Архив' };
    if (active && !schools.includes(active.school_id)) return { key: 'school', label: 'Нет доступа к школе педагога' };
  }
  return { key: 'ready', label: 'Настроен' };
}

export const needsSetup = (state) => ['role', 'school', 'profile'].includes(state.key);

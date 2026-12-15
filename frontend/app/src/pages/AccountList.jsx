import { useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Alert, Button, Select, Tabs, Tag } from 'antd';
import { usersApi } from '../api/endpoints';
import { ROLE_LABELS } from '../session/SessionContext';
import SearchInput from '../components/SearchInput';
import { DirectoryResults } from './DirectoryPrimitives';
import { matchesDirectorySearch } from './directoryData';
import { accessState, needsSetup } from './accessState';
import './accounts.css';

const colors = { teacher: 'cyan', director: 'blue', head: 'purple', group_head: 'geekblue', system_admin: 'gold' };
const roleItems = Object.entries(ROLE_LABELS).map(([value, label]) => ({ value, label }));

// сервер отдаёт роли и школы отдельно по каждому аккаунту
const queue = [];
let running = 0;
function limited(task) {
  return new Promise((resolve, reject) => {
    const run = () => {
      running++;
      Promise.resolve().then(task).then(resolve, reject).finally(() => {
        running--;
        queue.shift()?.();
      });
    };
    if (running < 6) run();
    else queue.push(run);
  });
}

function useAccountRows(accounts, schools, index, ready) {
  const queries = useQueries({ queries: accounts.flatMap(({ id }) =>
    [['roles', usersApi.roles], ['schools', usersApi.schoolIds]].map(([key, load]) => ({
      queryKey: ['users', id, key],
      staleTime: 60000,
      queryFn: ({ signal }) => limited(() => {
        signal.throwIfAborted();
        return load(id, { signal });
      }),
    }))) });
  const rows = accounts.map((account, i) => {
    const roles = queries[i * 2].data;
    const memberIds = queries[i * 2 + 1].data;
    const profiles = ready ? index.profiles.get(account.id) ?? [] : undefined;
    const state = accessState(account, roles, memberIds, profiles);
    const allSchools = roles?.includes('system_admin');
    const names = schools.filter((s) => allSchools || memberIds?.includes(s.id)).map((s) => s.name);
    return { account, roles, memberIds, state, profiles, allSchools, names };
  });
  const errors = queries.filter((q) => q.isError);
  return { rows, errors, busy: queries.some((q) => q.isPending) };
}

export default function AccountList({ users, schools, index, ready, me, onOpen, error, forbidden }) {
  const { rows, errors, busy } = useAccountRows(forbidden ? [] : users.data ?? [], schools, index, ready);
  const [filters, setFilters] = useState({});
  const [page, setPage] = useState(1);
  const [tab, setTab] = useState('all');
  const change = (key, value) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setPage(1);
  };
  const matches = rows.filter(({ account, roles, allSchools, memberIds, profiles, names }) =>
    (!filters.status || account.is_active === (filters.status === 'active')) &&
    (!filters.role || (filters.role === 'none' ? roles?.length === 0 : roles?.includes(filters.role))) &&
    (!filters.school || allSchools || memberIds?.includes(filters.school)) &&
    (!filters.profile || !ready || Boolean(profiles.length) === (filters.profile === 'linked')) &&
    matchesDirectorySearch(filters.search ?? '', account.name, account.login, account.phone, ...names, ...(roles ?? []).map((r) => ROLE_LABELS[r])));
  const pending = matches.filter((row) => needsSetup(row.state));
  const filtered = tab === 'setup' ? pending : matches;
  const select = (key, label, options, disabled = false) => (
    <Select aria-label={label} placeholder={label} value={filters[key]} allowClear disabled={disabled}
      showSearch={key === 'school'} optionFilterProp="label" options={options} onChange={(value) => change(key, value)} />
  );
  return <>
    <Tabs className="account-tabs" tabBarGutter={16} activeKey={tab} onChange={(value) => { setTab(value); setPage(1); }} items={[
      { key: 'all', label: 'Все · ' + matches.length },
      { key: 'setup', label: 'Требуют настройки' + (busy || !ready ? '' : ' · ' + pending.length) },
    ]} />
    <div className="directory-toolbar account-toolbar">
      <SearchInput aria-label="Поиск пользователей" value={filters.search ?? ''} onSearch={(s) => change('search', s)} placeholder="Имя, логин или телефон" />
      {select('role', 'Все роли', [...roleItems, { value: 'none', label: 'Без роли' }])}
      {select('school', 'Все школы', schools.map(({ id, name }) => ({ value: id, label: name })))}
      {select('status', 'Статус', [{ value: 'active', label: 'Активные' }, { value: 'inactive', label: 'Неактивные' }])}
      {select('profile', 'Профиль', [{ value: 'linked', label: 'Есть профиль' }, { value: 'unlinked', label: 'Без профиля' }], !ready)}
      {Object.values(filters).some(Boolean) && <Button type="link" onClick={() => { setFilters({}); setPage(1); }}>Сбросить всё</Button>}
    </div>
    {errors.length > 0 && <Alert type="warning" showIcon message="Часть прав не удалось проверить. Список по фильтрам может быть неполным."
      action={<Button onClick={() => errors.forEach((q) => q.refetch())}>Повторить</Button>} />}
    <DirectoryResults items={filtered} page={page} onPageChange={setPage} label="Пользователи"
      loading={!forbidden && (users.isPending || (busy && !filtered.length))}
      error={error} retry={forbidden ? undefined : users.refetch}
      empty={errors.length || !ready ? 'Нет результатов среди проверенных аккаунтов' : 'Нет пользователей по этим условиям'}
      renderItem={({ account, roles, state, names, profiles, allSchools }) => (
        <article key={account.id} role="listitem" className="directory-entry account-entry">
          <div className="directory-entry-main">
            <button className="directory-entry-title-button" onClick={() => onOpen(account.id)}>{account.name}</button>
            <div className="directory-entry-meta">{account.login}{account.id === me.id && ' (вы)'}</div>
          </div>
          <div className="account-roles">
            <div>{roles?.length ? roles.map((r) => <Tag key={r} color={colors[r]}>{ROLE_LABELS[r] ?? r}</Tag>) : roles ? 'Без роли' : '—'}</div>
            <div className="directory-entry-meta">{allSchools ? 'Все школы' : names.join(', ') || 'Школа не указана'}
              {profiles?.some((p) => p.is_active) && ' · ' + profiles.find((p) => p.is_active).subject}</div>
          </div>
          <span className={'account-state ' + (needsSetup(state) ? 'needs-setup' : state.key)}>{state.label}</span>
          <Button onClick={() => onOpen(account.id)}>{needsSetup(state) ? 'Настроить' : 'Доступ'}</Button>
        </article>
      )} />
  </>;
}

import { useState } from 'react';
import { Alert, App, AutoComplete, Button, Drawer, Form, Input, Select } from 'antd';
import { CheckOutlined, MinusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { useSession, ROLE_LABELS } from '../session/SessionContext';
import { useSchoolAdmin, useSchools, useUserAccess, useUsers } from '../api/queries';
import { PageHead } from '../components/common';
import SearchInput from '../components/SearchInput';
import { DirectoryResults } from './DirectoryPrimitives';
import { matchesDirectorySearch, useProfileIndex } from './directoryData';

function ProfileStatus({ profile, profilesResolved, schoolById }) {
  if (profile) {
    const school = schoolById.get(profile.school_id);
    return <>{profile.subject}{school ? ` / ${school.name}` : ''}{profile.is_active ? '' : ' / профиль неактивен'}</>;
  }
  return profilesResolved ? 'Профиль педагога не связан' : 'Связь с профилем не проверена';
}

const ROLES = ['teacher', 'director', 'head', 'group_head', 'system_admin'];

const RIGHTS = {
  teacher: [[true, 'Ввод своей фактической нагрузки'], [true, 'Свои анкеты, их тексты и своя аналитика'], [false, 'Данные других педагогов']],
  director: [[true, 'Школа, список педагогов, справочник работ'], [false, 'Фактическая нагрузка и самочувствие педагогов']],
  head: [[true, 'Фактическая нагрузка педагогов школы'], [true, 'Оценки анкет, охват, экспорт без имён'], [false, 'Тексты анкет — только автор']],
  group_head: [[true, 'Как у главы: нагрузка, оценки, экспорт в выбранной школе'], [false, 'Тексты анкет — только автор']],
  system_admin: [[true, 'Все школы, пользователи, справочник работ'], [true, 'Деактивация анкет']],
};

function AccessCard({ user, schools, profiles, profilesResolved }) {
  const { message, modal } = App.useApp();
  const { user: me } = useSession();
  const { roles, memberships, grant, revoke, addMember, removeMember } = useUserAccess(user.id);
  const { createTeacher } = useSchoolAdmin();
  const [role, setRole] = useState();
  const [schoolId, setSchoolId] = useState();
  const busy = [grant, revoke, addMember, removeMember, createTeacher].some((m) => m.isPending);
  const availableRoles = ROLES.filter((code) => !roles.data?.includes(code));
  const linked = schools.filter((s) => memberships.data?.includes(s.id));
  const availableSchools = schools.filter((s) => !memberships.data?.includes(s.id));
  const admin = roles.data?.includes('system_admin');
  const teacher = roles.data?.includes('teacher');
  const rowStyle = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 };

  const save = async (mutation, value, text, reset) => {
    try {
      await mutation.mutateAsync(value);
      reset?.(undefined);
      message.success(text);
    } catch (e) {
      message.error(e.message);
    }
  };

  const confirmSchoolRemoval = (school) => modal.confirm({
    title: `Отозвать доступ к школе «${school.name}» у пользователя ${user.name}?`,
    content: admin
      ? 'Явная привязка будет удалена. Администратор сохранит доступ ко всем школам по роли.'
      : 'Роли, остальные школы и профиль педагога сохранятся.',
    okText: 'Отозвать доступ',
    okButtonProps: { danger: true },
    cancelText: 'Отмена',
    onOk: () => save(removeMember, school.id, 'Привязка к школе удалена'),
  });

  const confirmRevoke = (code) => modal.confirm({
    title: `Снять роль «${ROLE_LABELS[code]}» у пользователя ${user.name}?`,
    content: 'Роль будет снята во всех школах. Привязки к школам и профиль педагога сохранятся.',
    okText: 'Снять роль',
    okButtonProps: { danger: true },
    cancelText: 'Отмена',
    onOk: () => save(revoke, code, `Роль «${ROLE_LABELS[code]}» снята`),
  });

  return (
    <section aria-label="Доступ пользователя">
      <div className="side-card-section">
        <div className="side-field-label">Назначенные роли</div>
        {roles.isPending ? 'Загрузка…' : roles.isError ? (
          <Alert type="error" message={roles.error.message} action={<Button onClick={() => roles.refetch()}>Повторить</Button>} />
        ) : roles.data.length ? roles.data.map((code) => (
          <div key={code} style={rowStyle}>
            <span>{ROLE_LABELS[code]}</span>
            {user.id === me.id && code === 'system_admin' ? (
              <span className="muted">Ваша роль</span>
            ) : (
              <Button danger size="small" disabled={busy} onClick={() => confirmRevoke(code)}>Снять роль</Button>
            )}
          </div>
        )) : <span className="muted">Роли не назначены</span>}
        {roles.isSuccess && availableRoles.length > 0 && (
          <>
            <Select
              aria-label="Роль" placeholder="Выберите роль" style={{ width: '100%', margin: '8px 0' }}
              value={role} onChange={setRole} disabled={busy}
              options={availableRoles.map((code) => ({ value: code, label: ROLE_LABELS[code] }))}
            />
            {role && (
              <div className="rights-preview">
                {RIGHTS[role].map(([okay, text]) => (
                  <div key={text} className={`right-line${okay ? '' : ' right-line--no'}`}>
                    {okay ? <CheckOutlined aria-label="доступно" /> : <MinusOutlined aria-label="недоступно" />}
                    <span>{text}</span>
                  </div>
                ))}
              </div>
            )}
            <Button type="primary" disabled={busy || !availableRoles.includes(role)} loading={grant.isPending}
              onClick={() => save(grant, role, 'Роль назначена', setRole)}>Назначить роль</Button>
          </>
        )}
        <div className="muted" style={{ marginTop: 8 }}>Роли действуют во всех доступных школах.</div>
      </div>

      <div className="side-card-section">
        <div className="side-field-label">Доступ к школам</div>
        {admin && <Alert type="info" message="Администратору доступны все школы. Ниже указаны отдельные привязки, которые сохранятся после снятия роли." />}
        {memberships.isPending ? 'Загрузка…' : memberships.isError ? (
          <Alert type="error" message={memberships.error.message} action={<Button onClick={() => memberships.refetch()}>Повторить</Button>} />
        ) : linked.length ? linked.map((school) => (
          <div key={school.id} style={rowStyle}>
            <span style={{ overflowWrap: 'anywhere' }}>{school.name}</span>
            <Button danger size="small" disabled={busy} onClick={() => confirmSchoolRemoval(school)}>
              {admin ? 'Отвязать' : 'Отозвать доступ'}
            </Button>
          </div>
        )) : <span className="muted">Нет привязок к школам</span>}
        {memberships.isSuccess && availableSchools.length > 0 && (
          <>
            <Select
              aria-label="Школа" placeholder="Выберите школу" style={{ width: '100%', margin: '8px 0' }}
              showSearch optionFilterProp="label" value={schoolId} onChange={setSchoolId} disabled={busy}
              options={availableSchools.map((s) => ({ value: s.id, label: s.name }))}
            />
            <Button type="primary" disabled={busy || !availableSchools.some((s) => s.id === schoolId)} loading={addMember.isPending}
              onClick={() => save(addMember, schoolId, 'Школа добавлена', setSchoolId)}>Выдать доступ</Button>
          </>
        )}
      </div>

      <div className="side-card-section">
        <div className="side-field-label">Профиль педагога</div>
        {profiles.map((p) => {
          const schoolName = schools.find((s) => s.id === p.school_id)?.name;
          return (
            <div key={p.id}>
              {schoolName} · {p.subject}{!p.is_active && ' · Архив'}
              {p.is_active && teacher && memberships.isSuccess && !memberships.data.includes(p.school_id) && !admin && (
                <Alert type="warning" message={`Для работы преподавателем необходимо предоставить доступ к школе «${schoolName}».`} />
              )}
            </div>
          );
        })}
        {profilesResolved && !profiles.length && !teacher && <span className="muted">Профиль не создан</span>}
        {profilesResolved && !profiles.length && teacher && (
          <>
            <p className="muted">Для работы преподавателем нужен профиль в одной из назначенных школ.</p>
            {linked.length > 0 && (
              <Form key={linked.map((s) => s.id).join()} layout="vertical" disabled={busy} onFinish={(v) => save(createTeacher, {
                schoolId: v.school_id,
                body: { user_id: user.id, full_name: user.name, external_id: v.external_id.trim(), subject: v.subject.trim() },
              }, 'Профиль создан')}>
                <Form.Item name="school_id" label="Школа профиля" rules={[{ required: true, message: 'Выберите школу' }]}>
                  <Select options={linked.map((s) => ({ value: s.id, label: s.name }))} />
                </Form.Item>
                <Form.Item name="external_id" label="Код педагога в школе" rules={[{ required: true, whitespace: true, message: 'Укажите код' }]}>
                  <Input maxLength={80} placeholder="например, t-007" />
                </Form.Item>
                <Form.Item name="subject" label="Предмет" rules={[{ required: true, whitespace: true, message: 'Укажите предмет' }]}>
                  <AutoComplete options={['Русский язык', 'Математика', 'История', 'Физика', 'Начальные классы'].map((value) => ({ value }))} />
                </Form.Item>
                <Button htmlType="submit" loading={createTeacher.isPending}>Создать профиль</Button>
              </Form>
            )}
          </>
        )}
      </div>
    </section>
  );
}

export default function Users() {
  const { user: me, role, roles } = useSession();
  const isAdmin = role === 'system_admin' || roles?.includes('system_admin');
  const users = useUsers({ enabled: isAdmin });
  const schools = useSchools();
  const schoolList = isAdmin ? schools.data ?? [] : [];
  const schoolById = new Map(schoolList.map((school) => [school.id, school]));
  const index = useProfileIndex(schoolList);
  const profilesResolved = schools.isSuccess && !index.pending && !index.failed;
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState();
  const [linkage, setLinkage] = useState();
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState(null);
  const accounts = users.data ?? [];
  const selected = accounts.find((account) => account.id === selectedId);
  const activeLinkage = profilesResolved ? linkage : undefined;
  const filtered = accounts.filter((account) => (
    (!status || account.is_active === (status === 'active')) &&
    (!activeLinkage || index.profiles.has(account.id) === (activeLinkage === 'linked')) &&
    matchesDirectorySearch(search, account.name, account.login, account.phone)
  ));
  const usersForbidden = !isAdmin || users.error?.status === 403;
  const usersError = usersForbidden ? 'У вас нет прав на просмотр пользователей.' : users.isError ? 'Не удалось загрузить пользователей.' : null;

  return (
    <div className="page directory-page">
      <PageHead title="Пользователи и доступ" />
      <section className="directory-panel" aria-label="Учётные записи">
        <div className="directory-toolbar">
          <SearchInput className="directory-search" aria-label="Поиск пользователей" value={search} onSearch={(value) => { setSearch(value); setPage(1); }} placeholder="Имя, логин или телефон" />
          <Select aria-label="Статус аккаунта" placeholder="Все аккаунты" allowClear value={status} onChange={(value) => { setStatus(value); setPage(1); }} options={[
            { value: 'active', label: 'Активные' }, { value: 'inactive', label: 'Неактивные' },
          ]} />
          <Select aria-label="Связь с профилем педагога" placeholder="Любая связь" allowClear disabled={!profilesResolved} value={activeLinkage} onChange={(value) => { setLinkage(value); setPage(1); }} options={[
            { value: 'linked', label: 'Есть профиль' }, { value: 'unlinked', label: 'Без профиля' },
          ]} />
        </div>
        {isAdmin && (schools.isError || index.failed) && (
          <Alert style={{ marginBottom: 12 }} type="warning" showIcon message="Не удалось проверить связь с профилями во всех школах." action={<Button size="small" onClick={() => { if (schools.isError) schools.refetch(); index.refresh(); }}>Повторить</Button>} />
        )}
        <DirectoryResults
          items={filtered}
          page={page}
          onPageChange={setPage}
          loading={!usersForbidden && users.isPending}
          error={usersError}
          retry={usersForbidden ? undefined : users.refetch}
          empty={search || status || activeLinkage ? 'По этим фильтрам пользователей нет' : 'Пользователей пока нет'}
          label="Пользователи"
          renderItem={(account) => (
            <article key={account.id} className="directory-entry" role="listitem">
              <div className="directory-entry-main">
                <button className="directory-entry-title-button" type="button" onClick={() => setSelectedId(account.id)}>{account.name}</button>
                <div className="directory-entry-meta">{account.login}{account.id === me.id && ' (вы)'}</div>
                <div className="directory-tags">
                  <span className={`directory-tag${account.is_active ? ' directory-tag-active' : ''}`}>{account.is_active ? 'Аккаунт активен' : 'Аккаунт неактивен'}</span>
                  <span className="directory-tag"><ProfileStatus profile={index.profiles.get(account.id)?.[0]} profilesResolved={profilesResolved} schoolById={schoolById} /></span>
                </div>
              </div>
              <div className="directory-actions"><Button size="small" onClick={() => setSelectedId(account.id)}>Доступ</Button></div>
            </article>
          )}
        />
      </section>
      <Drawer title="Пользователь и доступ" open={Boolean(selected) && !usersForbidden} onClose={() => setSelectedId(null)} size="default" destroyOnHidden>
        {selected && (
          <div className="directory-details">
            <h2>{selected.name}</h2>
            <dl>
              <dt>Логин</dt><dd>{selected.login}</dd>
              {selected.phone && <><dt>Телефон</dt><dd>{selected.phone}</dd></>}
              {selected.created_at && <><dt>Регистрация</dt><dd>{dayjs(selected.created_at).format('DD.MM.YYYY')}</dd></>}
              <dt>Аккаунт</dt><dd>{selected.is_active ? 'Активен' : 'Неактивен'}</dd>
              <dt>Профиль</dt><dd><ProfileStatus profile={index.profiles.get(selected.id)?.[0]} profilesResolved={profilesResolved} schoolById={schoolById} /></dd>
            </dl>
            {schools.isPending && <p className="directory-helper">Загружаем школы…</p>}
            {schools.isError && <p className="directory-helper">Выдача доступа станет доступна после загрузки школ.</p>}
            {schools.isSuccess && <AccessCard key={selected.id} user={selected} schools={schoolList} profiles={index.profiles.get(selected.id) ?? []} profilesResolved={profilesResolved} />}
          </div>
        )}
      </Drawer>
    </div>
  );
}

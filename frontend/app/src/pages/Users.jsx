import { useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { useQueries } from '@tanstack/react-query';
import {
  Alert, App, AutoComplete, Button, Card, Drawer, Empty, Form, Grid, Input, Select, Table,
} from 'antd';
import { CheckOutlined, MinusOutlined } from '@ant-design/icons';
import { useSession, ROLE_LABELS } from '../session/SessionContext';
import { useSchoolAdmin, useSchools, useUserAccess, useUsers } from '../api/queries';
import { schoolsApi } from '../api/endpoints';
import { PageHead } from '../components/common';
import SearchInput from '../components/SearchInput';
import { TableSkeleton } from '../components/Skeletons';

const ROLES = ['teacher', 'director', 'head', 'group_head', 'system_admin'];

const RIGHTS = {
  teacher: [[true, 'Ввод своей фактической нагрузки'], [true, 'Свои анкеты, их тексты и своя аналитика'], [false, 'Данные других педагогов']],
  director: [[true, 'Школа, список педагогов, справочник работ'], [false, 'Фактическая нагрузка и самочувствие педагогов']],
  head: [[true, 'Фактическая нагрузка педагогов школы'], [true, 'Оценки анкет, охват, экспорт без имён'], [false, 'Тексты анкет — только автор']],
  group_head: [[true, 'Как у главы: нагрузка, оценки, экспорт в выбранной школе'], [false, 'Тексты анкет — только автор']],
  system_admin: [[true, 'Все школы, пользователи, справочник работ'], [true, 'Деактивация анкет']],
};

function AccessCard({ user, schools, profiles }) {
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
    <Card className="side-card" aria-label="Доступ пользователя">
      <code className="code">{user.login}</code>
      <h2 className="side-card-title">{user.name}</h2>
      <div className="muted" style={{ fontSize: 14 }}>
        {user.phone ? `${user.phone} · ` : ''}с {user.created_at ? dayjs(user.created_at).format('D MMM YYYY') : '—'}
      </div>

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
              {p.restore_on && ` · Восстановление с ${dayjs(p.restore_on).format('DD.MM.YYYY')}`}
              {p.is_active && teacher && memberships.isSuccess && !memberships.data.includes(p.school_id) && !admin && (
                <Alert type="warning" message={`Для работы преподавателем необходимо предоставить доступ к школе «${schoolName}».`} />
              )}
            </div>
          );
        })}
        {!profiles.length && !teacher && <span className="muted">Профиль не создан</span>}
        {!profiles.length && teacher && (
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
    </Card>
  );
}

export default function Users() {
  const users = useUsers();
  const schoolsQ = useSchools();
  const schools = schoolsQ.data ?? [];
  const teacherLists = useQueries({
    queries: schools.map((s) => ({
      queryKey: ['schools', s.id, 'teachers', 'profiles'],
      queryFn: async ({ signal }) => {
        const profiles = [];
        for (let page = 1; ; page += 1) {
          const { items, total } = await schoolsApi.teachers(s.id, { page, pageSize: 200 }, { signal });
          profiles.push(...items.map((t) => ({ ...t, school_id: s.id })));
          if (!items.length || profiles.length >= total) return profiles;
        }
      },
    })),
  });
  const profilesByUser = useMemo(() => {
    const map = {};
    teacherLists.forEach((q) => {
      for (const t of q.data ?? []) {
        if (t.user_id) (map[t.user_id] ??= []).push(t);
      }
    });
    return map;
  }, [teacherLists]);
  const { user: me } = useSession();
  const [q, setQ] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const wide = Grid.useBreakpoint().xl;

  const rows = useMemo(() => {
    const s = q.toLowerCase();
    return (users.data ?? []).filter((u) => !s || u.name.toLowerCase().includes(s) || u.login.toLowerCase().includes(s));
  }, [users.data, q]);
  const selected = rows.find((u) => u.id === selectedId) ?? null;

  const columns = [
    {
      title: 'Пользователь',
      dataIndex: 'name',
      render: (v, u) => (
        <>
          <div style={{ fontWeight: 500 }}>{v}{u.id === me.id && <span className="muted"> · вы</span>}</div>
          <code className="code">{u.login}</code>
          {u.created_at && <span className="muted" style={{ fontSize: 12 }}> · с {dayjs(u.created_at).format('D MMM YYYY')}</span>}
        </>
      ),
    },
    { title: 'Педагог', key: 'teacher', render: (_, u) => (profilesByUser[u.id]?.length ? profilesByUser[u.id].map((t) => t.subject).join(', ') : <span className="muted">—</span>) },
    { title: 'Статус', dataIndex: 'is_active', render: (v) => (v ? <span style={{ color: '#145A50' }}>активен</span> : <span className="muted">отключён</span>) },
  ];

  const card = selected && <AccessCard key={selected.id} user={selected} schools={schools} profiles={profilesByUser[selected.id] ?? []} />;

  return (
    <div className="page">
      <PageHead
        title="Пользователи и доступ"
        sub="Люди регистрируются сами на странице входа. Здесь вы связываете их со школой, ролью и профилем педагога."
      />
      <div className="with-aside with-aside--wide">
        <Card style={{ minWidth: 0 }}>
          <div className="filter-bar" style={{ marginBottom: 12 }}>
            <SearchInput value={q} onSearch={setQ} placeholder="Имя или логин" style={{ width: 280, maxWidth: '100%' }} />
          </div>
          {users.isPending ? <TableSkeleton rows={8} /> : (
            <Table
              rowKey="id"
              dataSource={rows}
              columns={columns}
              size="middle"
              pagination={{ pageSize: 20, hideOnSinglePage: true, showTotal: (total, [a, b]) => `${a}–${b} из ${total}` }}
              rowClassName={(u) => (u.id === selectedId ? 'row-selected' : '')}
              onRow={(u) => ({ onClick: () => setSelectedId(u.id), style: { cursor: 'pointer' } })}
              locale={{ emptyText: 'Никого не нашли' }}
            />
          )}
        </Card>
        {wide && (card ?? <Card className="side-card"><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Выберите пользователя, чтобы выдать доступ" /></Card>)}
      </div>
      {!wide && (
        <Drawer open={Boolean(selected)} onClose={() => setSelectedId(null)} placement="bottom" height="90%" title="Доступ пользователя" styles={{ body: { padding: 0 } }}>
          {card}
        </Drawer>
      )}
    </div>
  );
}

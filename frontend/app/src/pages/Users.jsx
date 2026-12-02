import { useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { useQueries } from '@tanstack/react-query';
import {
  Alert, App, AutoComplete, Button, Card, Drawer, Empty, Form, Grid, Input, Select, Table,
} from 'antd';
import { CheckOutlined, MinusOutlined } from '@ant-design/icons';
import { useSession, ROLE_LABELS } from '../session/SessionContext';
import { useSchoolAdmin, useSchools, useUsers } from '../api/queries';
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
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const { addMember, createTeacher } = useSchoolAdmin();
  const role = Form.useWatch('role', form);
  const schoolId = Form.useWatch('school_id', form);
  const profileHere = profiles.find((p) => p.school_id === schoolId);
  const needProfile = role === 'teacher' && schoolId && !profileHere;
  const busy = addMember.isPending || createTeacher.isPending;

  const submit = async (v) => {
    try {
      if (needProfile) {
        await createTeacher.mutateAsync({
          schoolId: v.school_id,
          body: { user_id: user.id, full_name: user.name, external_id: v.external_id.trim(), subject: v.subject.trim() },
        });
      }
      await addMember.mutateAsync({ schoolId: v.school_id, body: { user_id: user.id, role: v.role } });
      message.success(`${user.name}: доступ выдан`);
      form.resetFields(['school_id', 'external_id', 'subject']);
    } catch (e) {
      message.error(e.status === 409 ? 'У пользователя уже есть доступ к этой школе' : e.message);
    }
  };

  return (
    <Card className="side-card" aria-label="Доступ пользователя">
      <code className="code">{user.login}</code>
      <h2 className="side-card-title">{user.name}</h2>
      <div className="muted" style={{ fontSize: 14 }}>
        {user.phone ? `${user.phone} · ` : ''}с {user.created_at ? dayjs(user.created_at).format('D MMM YYYY') : '—'}
      </div>

      <div className="side-card-section">
        <div className="side-field-label">Профиль педагога</div>
        {profiles.length
          ? profiles.map((p) => <div key={p.id} style={{ fontSize: 14 }}>{schools.find((s) => s.id === p.school_id)?.name} · {p.subject}</div>)
          : <div className="muted" style={{ fontSize: 14 }}>Не связан ни с одним педагогом</div>}
      </div>

      <div className="side-card-section">
        <div className="side-field-label">Выдать доступ к школе</div>
        <Form form={form} layout="vertical" requiredMark={false} onFinish={submit} disabled={busy}>
          <Form.Item name="school_id" label="Школа" rules={[{ required: true, message: 'Выберите школу' }]}>
            <Select placeholder="Школа" options={schools.map((s) => ({ value: s.id, label: s.name }))} />
          </Form.Item>
          <Form.Item name="role" label="Роль" rules={[{ required: true, message: 'Выберите роль' }]}>
            <Select placeholder="Роль" options={ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))} />
          </Form.Item>
          {needProfile && (
            <>
              <Alert type="info" showIcon style={{ marginBottom: 12 }} message="В этой школе у пользователя нет профиля педагога — создадим его." />
              <Form.Item name="external_id" label="Код педагога в школе" rules={[{ required: true, whitespace: true, message: 'Укажите код' }]}>
                <Input maxLength={80} placeholder="например, t-007" />
              </Form.Item>
              <Form.Item name="subject" label="Предмет" rules={[{ required: true, whitespace: true, message: 'Укажите предмет' }]}>
                <AutoComplete options={['Русский язык', 'Математика', 'История', 'Физика', 'Начальные классы'].map((value) => ({ value }))} />
              </Form.Item>
            </>
          )}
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
          <Button type="primary" htmlType="submit" loading={busy}>Выдать доступ</Button>
        </Form>
      </div>
      <div className="side-card-note" style={{ marginBottom: 0 }}>
        Роль действует во всех школах пользователя. Снять роль или доступ пока нельзя — в API нет такой операции.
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
      queryKey: ['schools', s.id, 'teachers', { page: 1, pageSize: 200 }],
      queryFn: ({ signal }) => schoolsApi.teachers(s.id, { pageSize: 200 }, { signal }),
    })),
  });
  const profilesByUser = useMemo(() => {
    const map = {};
    for (const q of teacherLists) for (const t of q.data?.items ?? []) if (t.user_id) (map[t.user_id] ??= []).push(t);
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
    { title: 'Статус', dataIndex: 'is_active', render: (v) => (v ? <span style={{ color: '#166534' }}>активен</span> : <span className="muted">отключён</span>) },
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

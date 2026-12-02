import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  App, AutoComplete, Button, Card, Drawer, Empty, Grid, Form, Input, Modal, Select, Skeleton, Tag,
} from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useSession } from '../session/SessionContext';
import {
  useAllTeachers, useSchoolAdmin, useSchools, useTeachers, useUsers,
} from '../api/queries';
import { PageHead } from '../components/common';
import ServerTable from '../components/ServerTable';

function TeacherCard({ teacher, canAnalytics, userName }) {
  const navigate = useNavigate();
  return (
    <Card className="side-card" aria-label="Карточка педагога">
      <code className="code">{teacher.external_id}</code>
      <h2 className="side-card-title">{teacher.full_name ?? teacher.external_id}</h2>
      <div className="muted" style={{ fontSize: 14 }}>{teacher.subject}</div>
      <div className="side-card-note">
        Учётная запись: {teacher.user_id ? <b>{userName ?? 'связана'}</b> : 'не связана'}.
        {!teacher.is_active && <> Профиль деактивирован.</>}
      </div>
      {canAnalytics && <Button onClick={() => navigate(`/analytics/teachers/${teacher.id}`)}>Аналитика</Button>}
    </Card>
  );
}

export function AddTeacherModal({ open, schoolId, subjects, users, initialUserId, onClose, onDone }) {
  const [form] = Form.useForm();
  const { message } = App.useApp();
  const { createTeacher } = useSchoolAdmin();
  return (
    <Modal
      open={open}
      title="Новый педагог"
      okText="Добавить"
      cancelText="Отмена"
      confirmLoading={createTeacher.isPending}
      onCancel={onClose}
      destroyOnHidden
      afterOpenChange={(o) => o && initialUserId && form.setFieldsValue({ user_id: initialUserId, full_name: users.find((u) => u.id === initialUserId)?.name })}
      onOk={async () => {
        const v = await form.validateFields();
        try {
          const t = await createTeacher.mutateAsync({
            schoolId,
            body: { ...v, full_name: v.full_name?.trim() || null, external_id: v.external_id.trim(), subject: v.subject.trim(), user_id: v.user_id ?? null },
          });
          message.success('Педагог добавлен');
          onDone?.(t);
          onClose();
        } catch (e) {
          message.error(e.message);
        }
      }}
    >
      <Form form={form} layout="vertical" requiredMark={false} preserve={false}>
        <Form.Item name="full_name" label="ФИО">
          <Input maxLength={255} placeholder="Фамилия Имя Отчество" />
        </Form.Item>
        <Form.Item name="external_id" label="Код в школе" rules={[{ required: true, whitespace: true, message: 'Укажите код' }]}>
          <Input maxLength={80} placeholder="например, t-007" />
        </Form.Item>
        <Form.Item name="subject" label="Предмет" rules={[{ required: true, whitespace: true, message: 'Укажите предмет' }]}>
          <AutoComplete
            placeholder="Выберите или введите"
            options={subjects.map((x) => ({ value: x }))}
            filterOption={(input, o) => o.value.toLowerCase().includes(input.toLowerCase())}
          />
        </Form.Item>
        <Form.Item name="user_id" label="Учётная запись" extra="Связь нельзя поменять позже — проверьте, что выбран нужный человек.">
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="Не связывать"
            options={users.map((u) => ({ value: u.id, label: `${u.name} · ${u.login}` }))}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function AddSchoolModal({ open, onClose }) {
  const [form] = Form.useForm();
  const { message } = App.useApp();
  const { createSchool } = useSchoolAdmin();
  return (
    <Modal
      open={open}
      title="Новая школа"
      okText="Создать"
      cancelText="Отмена"
      confirmLoading={createSchool.isPending}
      onCancel={onClose}
      destroyOnHidden
      onOk={async () => {
        const v = await form.validateFields();
        try {
          await createSchool.mutateAsync({ name: v.name.trim(), external_code: v.external_code?.trim() || null });
          message.success('Школа создана');
          onClose();
        } catch (e) {
          message.error(e.message);
        }
      }}
    >
      <Form form={form} layout="vertical" requiredMark={false} preserve={false}>
        <Form.Item name="name" label="Название" rules={[{ required: true, whitespace: true, message: 'Укажите название' }]}>
          <Input maxLength={255} placeholder="Школа № 101" />
        </Form.Item>
        <Form.Item name="external_code" label="Код">
          <Input maxLength={80} placeholder="school-101" />
        </Form.Item>
      </Form>
    </Modal>
  );
}

export default function Schools() {
  const { school, setSchoolId, role } = useSession();
  const isAdmin = role === 'system_admin';
  const schoolsQ = useSchools();
  const users = useUsers({ enabled: isAdmin });
  const [subject, setSubject] = useState();
  const [pg, setPg] = useState({ page: 1, pageSize: 20 });
  const [selected, setSelected] = useState(null);
  const [adding, setAdding] = useState(null);

  const teachers = useTeachers(school?.id, { subject, ...pg });
  const all = useAllTeachers(school?.id);
  const subjects = useMemo(() => [...new Set((all.data?.items ?? []).map((t) => t.subject))].sort(), [all.data]);
  const userById = useMemo(() => Object.fromEntries((users.data ?? []).map((u) => [u.id, u])), [users.data]);
  const canAnalytics = ['head', 'group_head', 'system_admin'].includes(role);
  const wide = Grid.useBreakpoint().xl;
  const pickSchool = (id) => { setSchoolId(id); setSelected(null); setSubject(undefined); setPg((p) => ({ ...p, page: 1 })); };
  const linkedUserIds = new Set((all.data?.items ?? []).map((t) => t.user_id).filter(Boolean));

  const columns = [
    { title: 'Педагог', dataIndex: 'full_name', render: (v, t) => <Button type="link" style={{ padding: 0, height: 'auto' }} onClick={() => setSelected(t)}>{v ?? t.external_id}</Button> },
    { title: 'Код', dataIndex: 'external_id', render: (v) => <code className="code">{v}</code> },
    { title: 'Предмет', dataIndex: 'subject', render: (v) => <span className="muted">{v}</span> },
    {
      title: 'Учётная запись',
      dataIndex: 'user_id',
      render: (v) => (v ? <Tag bordered={false} className="tag-ok">{userById[v]?.login ?? 'связана'}</Tag> : <span className="muted">нет</span>),
    },
    { title: 'Статус', dataIndex: 'is_active', render: (v) => (v ? 'работает' : <span className="muted">не работает</span>) },
  ];

  return (
    <div className="page">
      <PageHead
        title="Школы и педагоги"
        sub="Состав школ. Нагрузка и анкеты здесь не показываются."
        extra={isAdmin && (
          <>
            <Button icon={<PlusOutlined />} onClick={() => setAdding('school')}>Школа</Button>
            <Button type="primary" icon={<PlusOutlined />} disabled={!school} onClick={() => setAdding('teacher')}>Педагог</Button>
          </>
        )}
      />

      <div className="school-cards">
        {schoolsQ.isPending
          ? [0, 1].map((i) => <Card key={i}><Skeleton active title={{ width: 220 }} paragraph={{ rows: 1 }} /></Card>)
          : schoolsQ.data.map((s) => (
            <button key={s.id} type="button" aria-pressed={s.id === school?.id} className={`school-card${s.id === school?.id ? ' school-card--on' : ''}`} onClick={() => pickSchool(s.id)}>
              <span className="school-card-head">
                <span style={{ fontWeight: 600 }}>{s.name}</span>
                {s.external_code && <code className="code">{s.external_code}</code>}
              </span>
              {s.id === school?.id && all.data && (
                <span className="school-card-stats">
                  <span><b>{all.data.total}</b> педагогов</span>
                  <span><b>{linkedUserIds.size}</b> с учётной записью</span>
                </span>
              )}
            </button>
          ))}
        {schoolsQ.data && !schoolsQ.data.length && <Empty description="Школ пока нет" />}
      </div>

      {school && (
        <div className="with-aside">
          <Card title={`Педагоги · ${school.name}`} style={{ minWidth: 0 }}>
            <div className="filter-bar" style={{ marginBottom: 12 }}>
              <Select
                allowClear
                placeholder="Все предметы"
                aria-label="Предмет"
                value={subject}
                style={{ minWidth: 220 }}
                options={subjects.map((s) => ({ value: s, label: s }))}
                onChange={(v) => { setSubject(v); setPg((p) => ({ ...p, page: 1 })); }}
              />
            </div>
            <ServerTable
              query={teachers}
              columns={columns}
              page={pg.page}
              pageSize={pg.pageSize}
              onPageChange={(page, pageSize) => setPg({ page, pageSize })}
              size="middle"
              scroll={{ x: 520 }}
              rowClassName={(t) => (t.id === selected?.id ? 'row-selected' : '')}
              onRow={(t) => ({ onClick: () => setSelected(t), style: { cursor: 'pointer' } })}
              locale={{ emptyText: subject ? 'По этому предмету никого' : 'В школе пока нет педагогов' }}
            />
          </Card>

          {wide && (selected
            ? <TeacherCard key={selected.id} teacher={selected} canAnalytics={canAnalytics} userName={userById[selected.user_id]?.name} />
            : <Card className="side-card"><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Выберите педагога" /></Card>)}
        </div>
      )}

      {!wide && (
        <Drawer open={Boolean(selected)} onClose={() => setSelected(null)} placement="bottom" height="60%" title="Карточка педагога" styles={{ body: { padding: 0 } }}>
          {selected && <TeacherCard key={selected.id} teacher={selected} canAnalytics={canAnalytics} userName={userById[selected.user_id]?.name} />}
        </Drawer>
      )}

      {isAdmin && (
        <>
          <AddSchoolModal open={adding === 'school'} onClose={() => setAdding(null)} />
          <AddTeacherModal
            open={adding === 'teacher'}
            schoolId={school?.id}
            subjects={subjects}
            users={(users.data ?? []).filter((u) => !linkedUserIds.has(u.id))}
            onClose={() => setAdding(null)}
          />
        </>
      )}
    </div>
  );
}

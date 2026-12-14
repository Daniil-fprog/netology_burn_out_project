import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, App, AutoComplete, Checkbox, DatePicker, Button, Card, Drawer, Empty, Grid, Form, Input, Modal, Select, Skeleton, Tag,
} from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useSession } from '../session/SessionContext';
import {
  useAllTeachers, useSchoolAdmin, useSchools, useTeachers, useUsers,
} from '../api/queries';
import { PageHead } from '../components/common';
import ServerTable from '../components/ServerTable';

function TransferTeacher({ teacher }) {
  const { school, schools, setSchoolId } = useSession();
  const { message } = App.useApp();
  const { transfer } = useSchoolAdmin();
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const options = schools.filter((s) => s.id !== school.id).map((s) => ({ value: s.id, label: s.name }));
  const submit = async ({ transfer_date, ...values }) => {
    try {
      const result = await transfer.mutateAsync({
        schoolId: school.id, teacherId: teacher.id,
        body: { ...values, external_id: values.external_id.trim(), subject: values.subject.trim(), transfer_date: transfer_date.format('YYYY-MM-DD') },
      });
      setOpen(false);
      setSchoolId(result.school_id);
      message.success('Педагог переведён. История сохранена в прежней школе.');
    } catch (e) {
      message.error(e.message);
    }
  };
  return (
    <>
      <Button type="primary" title="Перевести в другую школу" disabled={!options.length} onClick={() => setOpen(true)}>
        Перевести
      </Button>
      <Modal open={open} title={`Перевод · ${teacher.full_name || teacher.external_id}`}
        onCancel={() => !transfer.isPending && setOpen(false)} onOk={() => form.submit()}
        confirmLoading={transfer.isPending} okText="Перевести" cancelText="Отмена" destroyOnHidden>
        <p>Текущая школа — {school.name}</p>
        <Form form={form} layout="vertical" preserve={false} onFinish={submit} disabled={transfer.isPending}
          initialValues={{ subject: teacher.subject, transfer_date: dayjs() }}>
          <Form.Item name="school_id" label="Новая школа" rules={[{ required: true, message: 'Выберите школу' }]}>
            <Select showSearch optionFilterProp="label" options={options} placeholder="Выберите школу" />
          </Form.Item>
          <Form.Item name="external_id" label="Код в новой школе" rules={[{ required: true, whitespace: true, message: 'Укажите код' }]}>
            <Input maxLength={80} />
          </Form.Item>
          <Form.Item name="subject" label="Предмет" rules={[{ required: true, whitespace: true, message: 'Укажите предмет' }]}>
            <Input maxLength={150} />
          </Form.Item>
          <Form.Item name="transfer_date" label="Дата перевода" rules={[{ required: true, message: 'Выберите дату' }]}>
            <DatePicker format="DD.MM.YYYY" disabledDate={(d) => d.isAfter(dayjs(), 'day')} allowClear={false} />
          </Form.Item>
          <Alert type="info" showIcon message="Перевод вступит в силу сразу. В прежней школе останется история для чтения. В новой школе педагог получит доступ к своему профилю. При возвращении восстановится прежний профиль." />
        </Form>
      </Modal>
    </>
  );
}

const archiveReasons = ['Увольнение', 'Окончание трудового договора', 'Временное прекращение работы', 'Другое'];

function TeacherPeriod({ teacher }) {
  const { school } = useSession();
  const { message, modal } = App.useApp();
  const { changePeriod } = useSchoolAdmin();
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const archive = teacher.is_active;
  const scheduled = teacher.restore_on;
  const label = archive ? 'Архивировать' : scheduled ? 'Изменить дату восстановления' : 'Восстановить';
  const dateField = archive ? 'ended_on' : 'started_on';
  const earliest = archive ? undefined : dayjs(teacher.ended_on).add(1, 'day');
  const initialDay = scheduled ? dayjs(scheduled) : earliest?.isAfter(dayjs(), 'day') ? earliest : dayjs();
  const cancelRestore = () => modal.confirm({
    title: 'Отменить запланированное восстановление?',
    content: `${teacher.full_name || teacher.external_id} останется в архиве школы «${school.name}».`,
    okText: 'Отменить восстановление',
    cancelText: 'Оставить дату',
    okButtonProps: { danger: true },
    onOk: async () => {
      try {
        await changePeriod.mutateAsync({ schoolId: school.id, teacherId: teacher.id, action: 'cancel-restore' });
        message.success('Восстановление отменено');
      } catch (e) {
        message.error(e.message);
      }
    },
  });
  const submit = async (values) => {
    try {
      const result = await changePeriod.mutateAsync({
        schoolId: school.id, teacherId: teacher.id, action: archive ? 'archive' : 'restore',
        body: { ...values, [dateField]: values[dateField].format('YYYY-MM-DD') },
      });
      setOpen(false);
      message.success(result.restore_on
        ? `Восстановление запланировано на ${dayjs(result.restore_on).format('DD.MM.YYYY')}`
        : archive ? 'Профиль перенесён в архив' : 'Профиль восстановлен');
    } catch (e) {
      message.error(e.message);
    }
  };
  return (
    <>
      <Button danger={archive} onClick={() => setOpen(true)}>{label}</Button>
      {scheduled && <Button danger onClick={cancelRestore}>Отменить восстановление</Button>}
      <Modal open={open} title={`${scheduled ? label : label + ' профиль'} · ${teacher.full_name || teacher.external_id}`}
        onCancel={() => !changePeriod.isPending && setOpen(false)} onOk={() => form.submit()}
        confirmLoading={changePeriod.isPending} okText={archive ? label : "Сохранить дату"} okButtonProps={{ danger: archive }}
        cancelText="Отмена" destroyOnHidden>
        <p>{school.name}</p>
        <Form form={form} layout="vertical" preserve={false} onFinish={submit} disabled={changePeriod.isPending}
          initialValues={{ [dateField]: initialDay, revoke_access: false }}>
          <Form.Item name={dateField} label={archive ? 'Последний день работы включительно' : 'Первый день нового периода'}
            rules={[{ required: true, message: 'Выберите дату' }]}>
            <DatePicker format="DD.MM.YYYY" minDate={earliest} maxDate={archive ? dayjs() : undefined} allowClear={false} />
          </Form.Item>
          {archive && <>
            <Form.Item name="archive_reason" label="Причина" rules={[{ required: true, message: 'Выберите причину' }]}>
              <Select options={archiveReasons.map((value) => ({ value, label: value }))} />
            </Form.Item>
            {teacher.user_id != null && <Form.Item name="revoke_access" valuePropName="checked">
              <Checkbox>Также отозвать доступ учётной записи к этой школе</Checkbox>
            </Form.Item>}
          </>}
          <Alert type="info" showIcon message={archive
            ? 'Заполнение журналов и анкет прекратится сразу. История, аналитика и роли сохранятся.'
            : 'До выбранной даты профиль останется в архиве. В этот день он восстановится автоматически. Если доступ к школе отозван, выдайте его отдельно в разделе «Пользователи».'} />
        </Form>
      </Modal>
    </>
  );
}

function TeacherCard({ teacher, canAnalytics, userName }) {
  const { role } = useSession();
  const navigate = useNavigate();
  return (
    <Card className="side-card" aria-label="Карточка педагога">
      <code className="code">{teacher.external_id}</code>
      <h2 className="side-card-title">{teacher.full_name ?? teacher.external_id}</h2>
      <div className="muted" style={{ fontSize: 14 }}>{teacher.subject}</div>
      <div className="side-card-note">
        Учётная запись: {teacher.user_id ? <b>{userName ?? 'связана'}</b> : 'не связана'}.
        {teacher.ended_on && <div>Архив · последний день работы {dayjs(teacher.ended_on).format('DD.MM.YYYY')}</div>}
        {teacher.restore_on && <div><strong>Восстановление запланировано на {dayjs(teacher.restore_on).format('DD.MM.YYYY')}</strong></div>}
        {teacher.archive_reason && <div>Причина · {teacher.archive_reason}</div>}
        {teacher.previous_periods?.map((period) => (
          <div key={period.start}>{dayjs(period.start).format('DD.MM.YYYY')} — {dayjs(period.end).format('DD.MM.YYYY')}
            {period.archive_reason && ` · ${period.archive_reason}`}</div>
        ))}
        {teacher.is_active && teacher.started_on && <div>Работает с {dayjs(teacher.started_on).format('DD.MM.YYYY')}</div>}
        {!teacher.is_active && !teacher.ended_on && <> Профиль деактивирован.</>}
      </div>
      {canAnalytics && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
          {role === 'system_admin' && teacher.is_active && teacher.user_id != null && <TransferTeacher teacher={teacher} />}
          <Button onClick={() => navigate(`/analytics/teachers/${teacher.id}`)}>Аналитика</Button>
          {role === 'system_admin' && (teacher.is_active || teacher.ended_on) && <TeacherPeriod teacher={teacher} />}
        </div>
      )}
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
        <Form.Item name="user_id" label="Учётная запись" extra="Учётную запись нельзя заменить. Для смены школы используйте перевод в карточке педагога.">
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
  const { school } = useSession();
  const [params] = useSearchParams();
  const teacherId = params.get('teacher');
  return <SchoolDirectory key={`${school?.id}:${teacherId}`} initialTeacherId={teacherId} />;
}

function SchoolDirectory({ initialTeacherId }) {
  const { school, setSchoolId, role } = useSession();
  const isAdmin = role === 'system_admin';
  const schoolsQ = useSchools();
  const users = useUsers({ enabled: isAdmin });
  const [subject, setSubject] = useState();
  const all = useAllTeachers(school?.id);
  const initialIndex = all.data?.items.findIndex((t) => t.id === initialTeacherId) ?? -1;
  const [pagination, setPg] = useState(null);
  const pg = pagination ?? { page: Math.floor(Math.max(0, initialIndex) / 20) + 1, pageSize: 20 };
  const [selection, setSelected] = useState();
  const selected = selection === undefined ? all.data?.items[initialIndex] : all.data?.items.find((t) => t.id === selection?.id) ?? selection;
  const [adding, setAdding] = useState(null);

  const teachers = useTeachers(school?.id, { subject, ...pg });
  const subjects = useMemo(() => [...new Set((all.data?.items ?? []).map((t) => t.subject))].sort(), [all.data]);
  const userById = useMemo(() => Object.fromEntries((users.data ?? []).map((u) => [u.id, u])), [users.data]);
  const canAnalytics = ['head', 'group_head', 'system_admin'].includes(role);
  const wide = Grid.useBreakpoint().xl;
  const pickSchool = (id) => { setSchoolId(id); setSelected(null); setSubject(undefined); setPg({ ...pg, page: 1 }); };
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
    { title: 'Статус', dataIndex: 'is_active', render: (v, t) => (v ? 'работает'
      : t.restore_on ? `Восстановление с ${dayjs(t.restore_on).format('DD.MM.YYYY')}` : <span className="muted">Архив</span>) },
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
                onChange={(v) => { setSubject(v); setPg({ ...pg, page: 1 }); }}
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

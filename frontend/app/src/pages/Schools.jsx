import dayjs from 'dayjs';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, App, AutoComplete, Checkbox, DatePicker, Button, Drawer, Empty, Form, Input, Modal, Select } from 'antd';
import { PlusOutlined, UploadOutlined } from '@ant-design/icons';
import { useSession } from '../session/SessionContext';
import { useSchoolAdmin, useSchools, useUsers } from '../api/queries';
import { PageHead } from '../components/common';
import SearchInput from '../components/SearchInput';
import { DirectoryResults } from './DirectoryPrimitives';
import { matchesDirectorySearch, teacherSaveError, useTeacherDirectory } from './directoryData';
import TeacherCsvImport from './TeacherCsvImport';
import MySchool from './MySchool';

function TransferTeacher({ teacher }) {
  const { school, schools, setSchoolId } = useSession();
  const navigate = useNavigate();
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
      navigate('/schools', { replace: true });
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
            <DatePicker format="DD.MM.YYYY" disabledDate={(d) => d.isAfter(dayjs(), 'day')
              || Boolean(teacher.started_on && d.isBefore(teacher.started_on, 'day'))} allowClear={false} />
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
  const earliest = archive ? (teacher.started_on ? dayjs(teacher.started_on) : undefined) : dayjs(teacher.ended_on).add(1, 'day');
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

function AddTeacherModal({ school, subjects, userOptions, onClose }) {
  const [form] = Form.useForm();
  const { message } = App.useApp();
  const { createTeacher } = useSchoolAdmin();
  const submit = async ({ full_name, external_id, subject, user_id }) => {
    try {
      await createTeacher.mutateAsync({
        schoolId: school.id,
        body: { full_name: full_name?.trim() || null, external_id: external_id.trim(), subject: subject.trim(), user_id: user_id ?? null },
      });
      message.success('Педагог добавлен');
      onClose();
    } catch (error) {
      message.error(teacherSaveError(error));
    }
  };

  return (
    <Modal
      open
      title="Новый педагог"
      okText="Добавить педагога"
      cancelText="Отмена"
      confirmLoading={createTeacher.isPending}
      onCancel={() => { if (!createTeacher.isPending) onClose(); }}
      onOk={() => form.submit()}
    >
      <p>Школа <strong>{school.name}</strong></p>
      <Form form={form} layout="vertical" requiredMark={false} onFinish={submit} disabled={createTeacher.isPending}>
        <Form.Item name="full_name" label="ФИО">
          <Input maxLength={255} />
        </Form.Item>
        <Form.Item name="external_id" label="Код в школе" rules={[{ required: true, whitespace: true, message: 'Укажите код' }]}>
          <Input maxLength={80} placeholder="например, t-007" />
        </Form.Item>
        <Form.Item name="subject" label="Предмет" rules={[{ required: true, whitespace: true, message: 'Укажите предмет' }]}>
          <AutoComplete
            options={subjects.map((value) => ({ value }))}
            filterOption={(input, option) => matchesDirectorySearch(input, option.value)}
          >
            <Input maxLength={150} />
          </AutoComplete>
        </Form.Item>
        <Form.Item name="user_id" label="Учётная запись" extra="Учётную запись нельзя заменить. Для смены школы используйте перевод в карточке педагога.">
          <Select allowClear showSearch optionFilterProp="label" placeholder="Без привязки" options={userOptions} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function AddSchoolModal({ onClose }) {
  const [form] = Form.useForm();
  const { message } = App.useApp();
  const { createSchool } = useSchoolAdmin();
  const submit = async ({ name, external_code }) => {
    try {
      await createSchool.mutateAsync({ name: name.trim(), external_code: external_code?.trim() || null });
      message.success('Школа создана');
      onClose();
    } catch (error) {
      message.error(error.message);
    }
  };

  return (
    <Modal
      open
      title="Новая школа"
      okText="Создать школу"
      cancelText="Отмена"
      confirmLoading={createSchool.isPending}
      onCancel={() => { if (!createSchool.isPending) onClose(); }}
      onOk={() => form.submit()}
    >
      <Form form={form} layout="vertical" requiredMark={false} onFinish={submit} disabled={createSchool.isPending}>
        <Form.Item name="name" label="Название" rules={[{ required: true, whitespace: true, message: 'Укажите название' }]}>
          <Input maxLength={255} placeholder="Школа № 101" />
        </Form.Item>
        <Form.Item name="external_code" label="Код школы">
          <Input maxLength={80} placeholder="school-101" />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function SchoolRoster({ school, schools, onChangeSchool, isAdmin, canSeeSchoolAnalytics }) {
  const navigate = useNavigate();
  const directory = useTeacherDirectory(school.id);
  const users = useUsers({ enabled: isAdmin });
  const [search, setSearch] = useState('');
  const [subject, setSubject] = useState();
  const [status, setStatus] = useState();
  const [page, setPage] = useState(1);
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('teacher');
  const setSelectedId = (id) => setParams(id ? { teacher: id } : {}, { replace: true });
  const [modal, setModal] = useState(null);
  const teachers = directory.data ?? [];
  const subjects = Array.from(new Set(teachers.map((teacher) => teacher.subject))).sort((a, b) => a.localeCompare(b, 'ru'));
  const accounts = new Map((users.data ?? []).map(({ id, name, login }) => [id, `${name} (${login})`]));
  const linkedIds = new Set(teachers.map((teacher) => teacher.user_id).filter((id) => id != null));
  const selected = teachers.find((teacher) => String(teacher.id) === selectedId);
  const filtered = teachers.filter((teacher) => (
    (!subject || teacher.subject === subject) &&
    (!status || teacher.is_active === (status === 'active')) &&
    matchesDirectorySearch(search, teacher.full_name, teacher.external_id, teacher.subject)
  ));
  const profileMissing = directory.error?.message === 'Учётная запись не связана с педагогом';
  const directoryError = directory.error?.status === 403
    ? profileMissing ? 'Ваш аккаунт не связан с профилем педагога в этой школе.' : 'Нет прав на просмотр педагогов этой школы.'
    : directory.isError ? 'Не удалось загрузить педагогов.' : null;

  return (
    <>
      <section className="directory-panel" aria-label="Выбранная школа">
        <div className="directory-scope">
          <div>
            <h2>{school.name}</h2>
            {(school.external_code || directory.isSuccess) && (
              <div className="directory-summary">
                {school.external_code && <span>{school.external_code}</span>}
                {directory.isSuccess && <>
                  <span>Работают {teachers.filter((t) => t.is_active).length}</span>
                  <span>В архиве {teachers.filter((t) => !t.is_active).length}</span>
                </>}
                {isAdmin && directory.isSuccess && <span>Связанных с аккаунтом {linkedIds.size}</span>}
              </div>
            )}
          </div>
          {schools.length > 1 && (
            <Select
              aria-label="Школа"
              showSearch
              optionFilterProp="label"
              value={school.id}
              onChange={onChangeSchool}
              options={schools.map(({ id, name }) => ({ value: id, label: name }))}
            />
          )}
        </div>
        {isAdmin && (
          <div className="directory-actions" style={{ marginTop: 14 }}>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setModal('teacher')}>Добавить педагога</Button>
            <Button icon={<UploadOutlined />} disabled={!directory.isSuccess || directory.isFetching} onClick={() => setModal('import')}>Импорт CSV</Button>
          </div>
        )}
      </section>

      <section className="directory-panel" aria-label="Педагоги школы">
        <div className="directory-toolbar">
          <SearchInput className="directory-search" aria-label="Поиск педагогов" placeholder="Имя, код или предмет" value={search} onSearch={(value) => { setSearch(value); setPage(1); }} />
          <Select aria-label="Предмет" allowClear showSearch placeholder="Предмет" value={subject} onChange={(value) => { setSubject(value); setPage(1); }} options={subjects.map((value) => ({ value, label: value }))} />
          <Select aria-label="Статус профиля" allowClear placeholder="Все профили" value={status} onChange={(value) => { setStatus(value); setPage(1); }} options={[
            { value: 'active', label: 'Активные' }, { value: 'inactive', label: 'Неактивные' },
          ]} />
        </div>
        <DirectoryResults
          items={filtered}
          page={page}
          onPageChange={setPage}
          loading={directory.isPending}
          error={directoryError}
          retry={directory.error?.status !== 403 ? directory.refetch : undefined}
          empty={search || subject || status ? 'По этим фильтрам педагогов нет' : 'В этой школе пока нет педагогов'}
          label="Педагоги"
          renderItem={(teacher) => (
            <article key={teacher.id} className="directory-entry" role="listitem">
              <div className="directory-entry-main">
                <button className="directory-entry-title-button" type="button" onClick={() => setSelectedId(teacher.id)}>{teacher.full_name || teacher.external_id}</button>
                <div className="directory-entry-meta">{teacher.subject} / {teacher.external_id}</div>
                <div className="directory-tags">
                  <span className={`directory-tag${teacher.is_active ? ' directory-tag-active' : ''}`}>{teacher.is_active ? 'Профиль активен' : teacher.restore_on ? `Восстановление с ${dayjs(teacher.restore_on).format('DD.MM.YYYY')}` : 'Профиль неактивен'}</span>
                  {isAdmin && <span className="directory-tag">{teacher.user_id != null ? 'Аккаунт связан' : 'Аккаунт не связан'}</span>}
                </div>
              </div>
              {canSeeSchoolAnalytics && <div className="directory-actions"><Button size="small" onClick={() => navigate(`/analytics/teachers/${teacher.id}`)}>Аналитика</Button></div>}
            </article>
          )}
        />
      </section>

      <Drawer open={Boolean(selected)} onClose={() => setSelectedId(null)} title="Профиль педагога" size="default" destroyOnHidden>
        {selected && (
          <div className="directory-details">
            <h2>{selected.full_name || selected.external_id}</h2>
            <dl>
              <dt>Школа</dt><dd>{school.name}</dd>
              <dt>Предмет</dt><dd>{selected.subject}</dd>
              <dt>Код</dt><dd>{selected.external_id}</dd>
              <dt>Профиль</dt><dd>{selected.is_active ? 'Активен' : 'Неактивен'}</dd>
              {isAdmin && <><dt>Аккаунт</dt><dd>{selected.user_id != null ? accounts.get(selected.user_id) || 'Связан' : 'Не связан'}</dd></>}
            </dl>
            {selected.ended_on && <div>Архив · последний день работы {dayjs(selected.ended_on).format('DD.MM.YYYY')}</div>}
            {selected.restore_on && <div><strong>Восстановление запланировано на {dayjs(selected.restore_on).format('DD.MM.YYYY')}</strong></div>}
            {selected.archive_reason && <div>Причина · {selected.archive_reason}</div>}
            {selected.previous_periods?.map((period) => (
              <div key={period.start}>{dayjs(period.start).format('DD.MM.YYYY')} — {dayjs(period.end).format('DD.MM.YYYY')}
                {period.archive_reason && ` · ${period.archive_reason}`}</div>
            ))}
            {selected.is_active && selected.started_on && <div>Работает с {dayjs(selected.started_on).format('DD.MM.YYYY')}</div>}
            <div style={{ display: 'grid', gap: 10, marginTop: 16 }}>
              {canSeeSchoolAnalytics && <Button onClick={() => navigate(`/analytics/teachers/${selected.id}`)}>Открыть аналитику</Button>}
              {isAdmin && selected.is_active && selected.user_id != null && <TransferTeacher teacher={selected} />}
              {isAdmin && (selected.is_active || selected.ended_on) && <TeacherPeriod teacher={selected} />}
            </div>
          </div>
        )}
      </Drawer>
      {modal === 'teacher' && <AddTeacherModal school={school} subjects={subjects} userOptions={(users.data ?? []).filter(({ id }) => !linkedIds.has(id)).map(({ id, name, login }) => ({ value: id, label: `${name} (${login})` }))} onClose={() => setModal(null)} />}
      {modal === 'import' && <TeacherCsvImport school={school} teachers={teachers} onClose={() => setModal(null)} />}
    </>
  );
}

export default function Schools() {
  const { school, setSchoolId, role } = useSession();
  const isAdmin = role === 'system_admin';
  const canSeeSchoolAnalytics = ['head', 'group_head', 'system_admin'].includes(role);
  const teacherRole = role === 'teacher';
  const schools = useSchools();
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();
  const Roster = teacherRole ? MySchool : SchoolRoster;

  return (
    <div className="page directory-page">
      <PageHead
        title={teacherRole ? "Моя школа" : "Школы и педагоги"}
        extra={isAdmin && <Button icon={<PlusOutlined />} onClick={() => setAdding(true)}>Создать школу</Button>}
      />
      {schools.isError && (
        <Alert type="error" showIcon message="Не удалось загрузить школы" action={<Button size="small" onClick={() => schools.refetch()}>Повторить</Button>} />
      )}
      {school && <Roster key={school.id} school={school} schools={schools.data ?? []} onChangeSchool={(id) => { setSchoolId(id); navigate('/schools', { replace: true }); }} isAdmin={isAdmin} canSeeSchoolAnalytics={canSeeSchoolAnalytics} />}
      {!school && schools.isSuccess && <div className="directory-panel"><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={isAdmin ? 'Школ пока нет' : 'Нет доступных школ'} /></div>}
      {adding && <AddSchoolModal onClose={() => setAdding(false)} />}
    </div>
  );
}

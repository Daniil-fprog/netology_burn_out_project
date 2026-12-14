import { useState } from 'react';
import { App, Button, Form, Input, InputNumber, Modal, Segmented, Select, Switch } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useSession } from '../session/SessionContext';
import { useWorkTypeMutations, useWorkTypes } from '../api/queries';
import { PageHead } from '../components/common';
import SearchInput from '../components/SearchInput';
import { DirectoryResults } from './DirectoryPrimitives';
import { matchesDirectorySearch } from './directoryData';

const GROUP_LABELS = {
  teaching: 'Учебная работа',
  teaching_support: 'Подготовка и проверка',
  administrative: 'Документы',
  communication: 'Общение',
  student_support: 'Классное руководство',
  professional_development: 'Совещания и методика',
  other: 'Прочее',
};
const getGroupLabel = (value) => GROUP_LABELS[value] ?? value;
const weightFormat = new Intl.NumberFormat('ru', { minimumFractionDigits: 2, maximumFractionDigits: 4 });

function WorkTypeModal({ initial, groups, onClose, onSave, saving }) {
  const [form] = Form.useForm();
  const isNew = !initial.id;

  return (
    <Modal
      open
      title={isNew ? 'Новый вид работы' : 'Изменить вид работы'}
      okText="Сохранить"
      cancelText="Отмена"
      confirmLoading={saving}
      onCancel={() => { if (!saving) onClose(); }}
      onOk={() => form.submit()}
    >
      <Form form={form} layout="vertical" requiredMark={false} initialValues={isNew ? { complexity_weight: 0, requires_comment: false } : { ...initial, complexity_weight: Number(initial.complexity_weight) }} onFinish={onSave} disabled={saving}>
        <Form.Item
          name="code"
          label="Код"
          extra={isNew ? 'Латиница в нижнем регистре, цифры, «_» и «-».' : undefined}
          rules={[{ required: true, message: 'Укажите код' }, { pattern: /^[a-z0-9_-]+$/, message: 'Допустимы a–z, 0–9, «_» и «-»' }]}
        >
          <Input disabled={!isNew} maxLength={80} />
        </Form.Item>
        <Form.Item name="name" label="Название" rules={[{ required: true, whitespace: true, message: 'Укажите название' }]}>
          <Input maxLength={255} />
        </Form.Item>
        <Form.Item name="category_group" label="Группа" rules={[{ required: true, message: 'Выберите группу' }]}>
          <Select options={groups} />
        </Form.Item>
        <Form.Item
          name="complexity_weight"
          label="Вес сложности"
          extra="Значение от 0 до 1."
          rules={[{ required: true, message: 'Укажите вес' }]}
        >
          <InputNumber min={0} max={1} step={0.01} precision={4} decimalSeparator="," style={{ width: 140 }} />
        </Form.Item>
        <Form.Item name="requires_comment" label="Обязательный комментарий" valuePropName="checked">
          <Switch />
        </Form.Item>
        <Form.Item name="description" label="Описание">
          <Input.TextArea rows={2} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

const examples = {
  documentation: 'Заполнение журнала, отчётов и планов.',
  parent_communication: 'Переписка и встречи с родителями, родительские собрания.',
  lessons: 'Проведение занятий по расписанию.',
  grading: 'Проверка тетрадей, контрольных и домашних заданий.',
  preparation: 'Подбор материалов, составление заданий и презентаций.',
  meetings_methodology: 'Педсоветы, совещания и методические объединения.',
  substitutions: 'Уроки вместо отсутствующего коллеги.',
  class_management: 'Классные часы и организация мероприятий класса.',
  other: 'Если подходящего вида нет, опишите работу в комментарии.',
};

export default function WorkTypes() {
  const { role } = useSession();
  const { message, modal } = App.useApp();
  const canEdit = role === 'system_admin';
  const showCodes = role !== 'teacher' || canEdit;
  const [status, setStatus] = useState('active');
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState();
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState(null);
  const all = useWorkTypes({ includeArchived: true });
  const { save, archive, restore } = useWorkTypeMutations();
  const entries = all.data ?? [];
  const active = entries.filter((entry) => entry.is_active);
  const weightSum = active.reduce((sum, entry) => sum + Number(entry.complexity_weight), 0);
  const groups = Array.from(new Set(entries.map((entry) => entry.category_group))).sort((a, b) => getGroupLabel(a).localeCompare(getGroupLabel(b), 'ru'));
  const editorGroups = Array.from(new Set([...Object.keys(GROUP_LABELS), ...groups])).map((value) => ({ value, label: getGroupLabel(value) }));
  const rows = entries.filter((entry) => (
    entry.is_active === (status === 'active') && (!group || entry.category_group === group) &&
    matchesDirectorySearch(search, entry.name, showCodes ? entry.code : examples[entry.code], entry.description, getGroupLabel(entry.category_group))
  ));

  const onSave = async ({ code, name, description, ...rest }) => {
    const body = { ...rest, name: name.trim(), description: description?.trim() || null };
    try {
      await save.mutateAsync(editing.id ? { id: editing.id, body } : { body: { ...body, code } });
      message.success('Вид работы сохранён');
      setEditing(null);
    } catch (error) {
      message.error(error.message);
    }
  };

  const onArchive = (entry) => modal.confirm({
    title: `Перенести «${entry.name}» в архив?`,
    content: 'Этот вид работы исчезнет из выбора при новом вводе. Сделанные записи сохранятся.',
    okText: 'В архив',
    cancelText: 'Отмена',
    onOk: async () => {
      try {
        await archive.mutateAsync(entry.id);
        message.success('Вид работы перенесён в архив');
      } catch (error) {
        message.error(error.message);
        throw error;
      }
    },
  });

  const onRestore = async (entry) => {
    try {
      await restore.mutateAsync(entry.id);
      message.success('Вид работы возвращён из архива');
    } catch (error) {
      message.error(error.message);
    }
  };

  const filtersActive = search || group;
  return (
    <div className="page directory-page">
      <PageHead title="Виды работ" extra={canEdit && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing({})}>Добавить вид работы</Button>} />
      <section className="directory-panel" aria-label="Справочник видов работ">
        <div className="directory-toolbar">
          <SearchInput className="directory-search" aria-label="Поиск видов работ" value={search} onSearch={(value) => { setSearch(value); setPage(1); }} placeholder={showCodes ? 'Название или код' : 'Название или описание'} />
          <Select aria-label="Группа видов работ" allowClear placeholder="Все группы" value={group} onChange={(value) => { setGroup(value); setPage(1); }} options={groups.map((value) => ({ value, label: getGroupLabel(value) }))} />
          <Segmented aria-label="Статус вида работы" value={status} onChange={(value) => { setStatus(value); setPage(1); }} options={[
            { value: 'active', label: 'Активные' }, { value: 'archived', label: 'Архив' },
          ]} />
        </div>
        {canEdit && active.length > 0 && (
          <div className={`info-banner${Math.abs(weightSum - 1) >= 0.005 ? ' info-banner--warn' : ''}`}>
            <strong>Вес сложности — доля категории в общей сложности работы.</strong>
            <span>Сумма весов активных видов работы {weightFormat.format(weightSum)}. Ориентир 1,00.</span>
          </div>
        )}
        <DirectoryResults
          items={rows}
          page={page}
          onPageChange={setPage}
          loading={all.isPending}
          error={all.isError ? 'Не удалось загрузить справочник.' : null}
          retry={all.refetch}
          empty={filtersActive ? 'По этим фильтрам видов работ нет' : status === 'archived' ? 'В архиве пока нет видов работ' : 'Активных видов работ пока нет'}
          label="Виды работ"
          renderItem={(entry) => (
            <article key={entry.id} className="directory-entry" role="listitem">
              <div className="directory-entry-main">
                <h2 className="directory-entry-title">{entry.name}</h2>
                <div className="directory-entry-meta">{getGroupLabel(entry.category_group)}{showCodes && ` / ${entry.code}`}</div>
                {!showCodes && !entry.description && examples[entry.code] && <p className="directory-helper">{examples[entry.code]}</p>}
                {entry.description && <p className="directory-helper">{entry.description}</p>}
                {(entry.requires_comment || canEdit) && (
                  <div className="directory-tags">
                    {entry.requires_comment && <span className="directory-tag">Нужен комментарий</span>}
                    {canEdit && <span className="directory-tag">Вес {weightFormat.format(entry.complexity_weight)}</span>}
                  </div>
                )}
              </div>
              {canEdit && (
                <div className="directory-actions">
                  <Button size="small" onClick={() => setEditing(entry)}>Изменить</Button>
                  {entry.is_active
                    ? <Button size="small" color="red" variant="solid" disabled={archive.isPending} onClick={() => onArchive(entry)}>В архив</Button>
                    : <Button size="small" color="green" variant="solid" loading={restore.isPending && restore.variables === entry.id} disabled={restore.isPending} onClick={() => onRestore(entry)}>Вернуть</Button>}
                </div>
              )}
            </article>
          )}
        />
      </section>
      {canEdit && editing && <WorkTypeModal initial={editing} groups={editorGroups} saving={save.isPending} onClose={() => setEditing(null)} onSave={onSave} />}
    </div>
  );
}

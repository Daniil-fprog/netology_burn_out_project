import { useState } from 'react';
import { Alert, Button, Pagination, Skeleton } from 'antd';
import { LeftOutlined, RightOutlined } from '@ant-design/icons';

export function QueryIssue({ query, title = 'Не удалось загрузить данные' }) {
  return <Alert type="warning" message={query.isPaused ? 'Нет соединения' : title}
    action={<Button onClick={() => query.refetch()}>Повторить</Button>} />;
}

export function QueryContent({ query, children }) {
  if (query.isError || query.isPaused) return <QueryIssue query={query} />;
  if (query.isPending || query.isPlaceholderData) return <Skeleton active />;
  return children(query.data);
}

export function Browse({ offset, setOffset, unit, label, first = false }) {
  return (
    <div className="overview-browse">
      <Button type="text" icon={<LeftOutlined />} disabled={first} aria-label={unit === 'week' ? 'Предыдущая неделя' : 'Предыдущий период'}
        onClick={() => setOffset(offset - 1)} />
      <span aria-live="polite">{label}</span>
      <Button type="text" icon={<RightOutlined />} disabled={!offset} aria-label={unit === 'week' ? 'Следующая неделя' : 'Следующий период'}
        onClick={() => setOffset(offset + 1)} />
      <Button size="small" disabled={!offset} onClick={() => setOffset(0)}>Сегодня</Button>
    </div>
  );
}

export function PagedList({ items, children, empty }) {
  const [page, setPage] = useState(1);
  const size = 8;
  if (!items.length) return <p className="muted">{empty}</p>;
  const current = Math.min(page, Math.ceil(items.length / size));
  return (
    <>
      {items.slice((current - 1) * size, current * size).map(children)}
      {items.length > size && <Pagination simple current={current} onChange={setPage} total={items.length}
        pageSize={size} showSizeChanger={false} size="small" />}
    </>
  );
}

export function PersonName({ person }) {
  return (
    <div className="overview-person">
      <b>{person.full_name || person.external_id || person.id}</b>
      {person.is_active === false && <span className="overview-archive">Архив</span>}
      <small>{person.subject}</small>
    </div>
  );
}

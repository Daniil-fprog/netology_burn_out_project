import { Alert, Button, Empty, Pagination, Skeleton } from 'antd';
import './directories.css';

const PAGE_SIZE = 12;

export function DirectoryResults({ items, page, onPageChange, empty, loading, error, retry, label, renderItem }) {
  if (loading) return <div className="directory-loading"><Skeleton active paragraph={{ rows: 4 }} /></div>;
  if (error) {
    return (
      <Alert
        type="error"
        showIcon
        message={error}
        action={retry && <Button size="small" onClick={retry}>Повторить</Button>}
      />
    );
  }
  if (!items.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={empty} />;

  const current = Math.min(page, Math.ceil(items.length / PAGE_SIZE));
  const start = (current - 1) * PAGE_SIZE;
  return (
    <>
      <div className="directory-list" role="list" aria-label={label}>
        {items.slice(start, start + PAGE_SIZE).map(renderItem)}
      </div>
      {items.length > PAGE_SIZE && (
        <Pagination
          className="directory-pagination"
          current={current}
          pageSize={PAGE_SIZE}
          total={items.length}
          onChange={onPageChange}
          showSizeChanger={false}
          showLessItems
          size="small"
        />
      )}
    </>
  );
}

import { useState } from 'react';
import { Link } from 'react-router-dom';
import dayjs from 'dayjs';
import { Alert, Button, Select, Skeleton } from 'antd';
import { BankOutlined, LineChartOutlined } from '@ant-design/icons';
import { useSession } from '../session/SessionContext';
import SearchInput from '../components/SearchInput';
import { DirectoryResults } from './DirectoryPrimitives';
import { matchesDirectorySearch, useColleagues, useTeacherDirectory } from './directoryData';
import './mySchool.css';

function Initials({ name }) {
  const initials = name?.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
  return <span className="staff-initials" aria-hidden>{initials || '—'}</span>;
}

export default function MySchool({ school, schools, onChangeSchool }) {
  const { user, teacherId } = useSession();
  const profile = useTeacherDirectory(school.id);
  const own = profile.data?.find((item) => item.user_id === user.id);
  const active = Boolean(!school.archived && own?.is_active && teacherId);
  const colleagues = useColleagues(school.id, active ? teacherId : null);
  const [search, setSearch] = useState('');
  const [subject, setSubject] = useState();
  const [page, setPage] = useState(1);
  const people = colleagues.data ?? [];
  const subjects = [...new Set(people.map((item) => item.subject))].sort((a, b) => a.localeCompare(b, 'ru'));
  const visible = people.filter((item) => (!subject || item.subject === subject)
    && matchesDirectorySearch(search, item.full_name, item.subject));
  const name = own?.full_name || user.name;

  return (
    <div className="my-school">
      <section className="directory-panel directory-scope school-heading">
        <BankOutlined aria-hidden />
        <h2>{school.name}</h2>
        {schools.length > 1 && <Select aria-label="Школа" value={school.id} onChange={onChangeSchool}
          options={schools.map((item) => ({ value: item.id, label: item.name }))} />}
        {active && colleagues.isSuccess && <div className="school-numbers">
          <span>Преподаватели <b>{people.length + 1}</b></span>
          <span>Предметы <b>{new Set([...subjects, own.subject]).size}</b></span>
        </div>}
      </section>
      <section className="directory-panel school-self">
        {profile.isPending ? <Skeleton active paragraph={{ rows: 1 }} /> : profile.isError ? (
          <Alert type="warning" message="Не удалось загрузить ваш профиль"
            action={<Button onClick={() => profile.refetch()}>Повторить</Button>} />
        ) : !own ? <Alert type="info" message="Для доступа к списку коллег нужен профиль преподавателя в этой школе." /> : <>
          <Initials name={name} />
          <div className="school-person">
            <h2>{name} <small>Вы</small></h2>
            <p>{own.subject}{own.started_on && <span className="school-since">В школе с {dayjs(own.started_on).format('D MMMM YYYY')}</span>}
              {own.ended_on && ' по ' + dayjs(own.ended_on).format('D MMMM YYYY')}</p>
            {!active && <span>Архивный профиль</span>}
          </div>
          <Link to="/analytics/teachers"><LineChartOutlined /> Моя аналитика</Link>
        </>}
      </section>
      {active && <section className="directory-panel colleagues">
        <div className="directory-toolbar">
          <h2>Коллеги {colleagues.isSuccess && <small>{visible.length}</small>}</h2>
          {people.length > 0 && <>
            <SearchInput className="directory-search" aria-label="Поиск коллег" placeholder="Имя или предмет" value={search}
              onSearch={(value) => { setSearch(value); setPage(1); }} />
            {subjects.length > 1 && <Select aria-label="Предмет" showSearch optionFilterProp="label" allowClear
              placeholder="Все предметы" value={subject} onChange={(value) => { setSubject(value); setPage(1); }}
              options={subjects.map((value) => ({ value, label: value }))} />}
          </>}
        </div>
        <DirectoryResults items={visible} page={page} onPageChange={setPage} label="Коллеги"
          loading={colleagues.isPending} error={colleagues.isError && 'Не удалось загрузить коллег'}
          retry={colleagues.refetch} empty={people.length ? 'По вашему запросу коллег не найдено' : 'Других преподавателей пока нет'}
          renderItem={(item, index) => (
            <article className="colleague" key={index} role="listitem">
              <Initials name={item.full_name} />
              <div className="school-person">
                <b>{item.full_name?.trim() || 'Имя не указано'}</b>
                <p>{item.subject}</p>
              </div>
            </article>
          )} />
      </section>}
    </div>
  );
}

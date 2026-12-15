import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Segmented } from 'antd';
import { ArrowRightOutlined } from '@ant-design/icons';
import { useSession } from '../../session/SessionContext';
import SearchInput from '../../components/SearchInput';
import { matchesDirectorySearch, useTeacherDirectory } from '../directoryData';
import { PagedList, PersonName, QueryContent } from './shared';

function Roster({ teachers, show }) {
  const [search, setSearch] = useState('');
  const [active, setActive] = useState(true);
  const [subject, setSubject] = useState(null);
  const current = teachers.filter((teacher) => teacher.is_active);
  const subjects = new Map();
  for (const teacher of current) {
    const name = teacher.subject?.trim();
    if (name) subjects.set(name, (subjects.get(name) ?? 0) + 1);
  }
  const filter = show('subjects') && subject && subjects.has(subject);
  const results = teachers.filter((teacher) => teacher.is_active === active
    && (!filter || teacher.subject?.trim() === subject)
    && matchesDirectorySearch(search, teacher.full_name, teacher.external_id, teacher.subject));

  return (
    <>
      <section className="overview-panel" data-tour="staff-summary">
        <div className="overview-head">
          <h2>Состав школы</h2>
          <Link to="/schools">Школы и педагоги <ArrowRightOutlined /></Link>
        </div>
        <div className="week-metrics">
          <div>Активные педагоги<strong>{current.length}</strong></div>
          <div>В архиве<strong>{teachers.length - current.length}</strong></div>
          <div>Предметы<strong>{subjects.size}</strong></div>
        </div>
        {show('subjects') && subjects.size > 0 && (
          <>
            <p className="muted">Выберите предмет, чтобы увидеть действующих педагогов.</p>
            <div className="overview-subjects">
              {[...subjects].sort(([a], [b]) => a.localeCompare(b, 'ru')).map(([name, count]) => (
                <Button key={name} aria-pressed={subject === name} type={subject === name ? 'primary' : 'default'}
                  onClick={() => { setActive(true); setSearch(''); setSubject(subject === name ? null : name); }}>
                  {name} · {count}
                </Button>
              ))}
            </div>
          </>
        )}
      </section>
      <section className="overview-panel" data-tour="staff-roster">
        <div className="overview-head">
          <h2>Педагоги</h2>
          <Segmented aria-label="Статус педагога" value={active ? 'active' : 'archive'}
            onChange={(value) => { setActive(value === 'active'); setSubject(null); }}
            options={[{ label: 'Активные', value: 'active' }, { label: 'Архив', value: 'archive' }]} />
        </div>
        <div className="overview-filters">
          <SearchInput aria-label="Поиск педагогов" placeholder="Имя, код или предмет" value={search} onSearch={setSearch} />
          {filter && <Button onClick={() => setSubject(null)}>Сбросить предмет</Button>}
          <span className="muted">Найдено {results.length}</span>
        </div>
        <PagedList key={JSON.stringify([search, filter && subject, active])} items={results}
          empty={search || filter ? 'Педагогов не найдено.' : active ? 'В школе пока нет активных педагогов.' : 'В архиве пока нет педагогов.'}>
          {(person) => <div className="staff-teacher" key={person.id}>
            <PersonName person={person} />{person.full_name && <span>{person.external_id}</span>}
          </div>}
        </PagedList>
      </section>
    </>
  );
}

export default function DirectorHome({ show }) {
  const { school, schools } = useSession();
  const query = useTeacherDirectory(school.id);
  return (
    <>
      <p className="muted">Доступно школ {schools.length}{school.external_code && ' · Код школы ' + school.external_code}</p>
      <QueryContent query={query}>{(teachers) => <Roster teachers={teachers} show={show} />}</QueryContent>
      {show('help') && <section className="overview-panel">
        <div className="overview-head"><h2>Как проверить данные школы</h2></div>
        <p>В разделе «Школы и педагоги» выберите школу и нажмите на имя педагога. Сверьте предмет и статус профиля. Для исправления данных обратитесь к администратору.</p>
        <p className="muted">Директору доступны справочники. Журналы нагрузки и ответы педагогов на анкеты закрыты.</p>
        <Link to="/settings/work-types">Виды работ <ArrowRightOutlined /></Link>
      </section>}
    </>
  );
}

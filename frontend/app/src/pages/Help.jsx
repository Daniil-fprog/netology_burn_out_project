import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRightOutlined, CompassOutlined, AimOutlined, LeftOutlined, RightOutlined, SearchOutlined, UserOutlined } from '@ant-design/icons';
import { Button, Input, Empty } from 'antd';
import { useSession } from '../session/SessionContext';
import { sections } from '../routes';
import TeacherGuide from '../components/TeacherGuide';
import { useTour } from '../components/SiteTour';
import { tourSteps } from '../components/tourSteps';
import { matchesDirectorySearch } from './directoryData';
import HelpPreview from './HelpPreview';
import './help.css';

const topics = [...sections, { path: '/profile', label: 'Профиль и настройки', icon: <UserOutlined /> }];

export default function Help() {
  const { role, school, roleLabel } = useSession();
  const tour = useTour();
  const [params, setParams] = useSearchParams();
  const search = params.get('q') || '';
  const steps = tourSteps('full', '', role, school?.archived);
  const groups = topics.map(({ path, label, icon }) => {
    const name = role === 'teacher' && path === '/schools' ? 'Моя школа' : label;
    const items = steps.filter((step) => step.path === path && matchesDirectorySearch(search, name, step.title, step.text));
    return { path, name, icon, items };
  }).filter((group) => group.items.length);
  const results = groups.flatMap((group) => group.items);
  const selected = steps[Number(params.get('step'))];
  const step = results.includes(selected) ? selected : results[0];
  const current = groups.find((group) => group.path === step?.path);
  const index = results.indexOf(step);
  const choose = (item) => setParams({ ...(search && { q: search }), step: steps.indexOf(item) }, { replace: true });
  const find = (text) => setParams(text ? { q: text } : {}, { replace: true });

  return (
    <div className="page help-page">
      <header className="page-head">
        <div><h1>Помощь</h1><div className="sub">{roleLabel} · Инструкции по разделам</div></div>
        <Input size="large" allowClear value={search} onChange={(e) => find(e.target.value)}
          aria-label="Поиск по инструкциям" prefix={<SearchOutlined />} placeholder="Найти инструкцию" />
      </header>
      <section className="help-start">
        <CompassOutlined className="help-compass" />
        <div><h2>Экскурсия по сайту</h2>
          <p>Пройдите основные шаги или посмотрите все разделы в своём темпе.</p>
        </div>
        <TeacherGuide />
      </section>
      {!step ? (
        <Empty description="По этому запросу инструкций нет">
          <Button onClick={() => find('')}>Сбросить поиск</Button>
        </Empty>
      ) : (
        <div className="help-layout">
          <nav className="help-topics" aria-label="Инструкции по разделам">
            {groups.map(({ path, name, icon, items }) => (
              <section key={path}>
                <button type="button" className="help-topic" aria-pressed={current.path === path} onClick={() => choose(items[0])}>
                  {icon}<span>{name}</span><small>{items.length}</small>
                </button>
                {current.path === path && items.length > 1 && items.map((item) => (
                  <button type="button" key={item.title} className="help-lesson" aria-current={item === step ? 'step' : undefined}
                    onClick={() => choose(item)}>{item.title}</button>
                ))}
              </section>
            ))}
          </nav>
          <select aria-label="Инструкция" className="help-select" value={index} onChange={(e) => choose(results[e.target.value])}>
            {groups.map(({ path, name, items }) => <optgroup label={name} key={path}>
              {items.map((item) => <option key={item.title} value={results.indexOf(item)}>{item.title}</option>)}
            </optgroup>)}
          </select>
          <article className="help-detail">
            <div className="help-toolbar">
              <span>{current.icon}{current.name}</span>
              <div>
                <span aria-live="polite">{index + 1} из {results.length}</span>
                <Button icon={<LeftOutlined />} aria-label="Предыдущая инструкция" disabled={index === 0} onClick={() => choose(results[index - 1])} />
                <Button icon={<RightOutlined />} aria-label="Следующая инструкция" disabled={index === results.length - 1} onClick={() => choose(results[index + 1])} />
              </div>
            </div>
            <h2 aria-live="polite">{step.title}</h2>
            <p>{step.text}</p>
            <HelpPreview kind={step.preview} />
            <footer>
              <Button type="primary" icon={<AimOutlined />} onClick={() => tour.showHint(step)}>Показать на странице</Button>
              <Link to={step.path}>Открыть раздел <ArrowRightOutlined /></Link>
            </footer>
          </article>
        </div>
      )}
    </div>
  );
}

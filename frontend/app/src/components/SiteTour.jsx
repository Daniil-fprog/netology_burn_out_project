import { createContext, startTransition, useContext, useLayoutEffect, useRef, useState } from 'react';
import { Button } from 'antd';
import { CloseOutlined, QuestionCircleOutlined } from '@ant-design/icons';
import { useLocation, useNavigate } from 'react-router-dom';
import { usePreferences } from '../Preferences';
import { tourSteps } from './tourSteps';
import './tour.css';

const TourContext = createContext(null);
export const useTour = () => useContext(TourContext);

export function PageHelp() {
  const tour = useTour();
  const { pathname } = useLocation();
  if (!tour || !tourSteps('page', pathname, tour.role, tour.archived).length) return null;
  return (
    <Button type="text" className="tour-question" icon={<QuestionCircleOutlined />} title="Как пользоваться страницей"
      aria-label="Как пользоваться страницей" onClick={() => tour.start('page')} />
  );
}

function Spotlight({ steps, index, move, end, mode }) {
  const modal = useRef(null);
  const panel = useRef(null);
  const mask = useRef(null);
  const step = steps[index];
  useLayoutEffect(() => {
    const dialog = modal.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  useLayoutEffect(() => {
    const main = document.querySelector('main.shell-content');
    const popup = panel.current;
    const frame = mask.current;
    let waiting = true;
    let current;
    let raf;
    const position = () => {
      if (waiting && main.querySelector('.ant-skeleton, [aria-busy="true"]')) return;
      waiting = false;
      const found = step.target.split(', ').map((s) => main.querySelector(s))
        .find((el) => el?.getClientRects().length) ?? main.querySelector('.page-head');
      if (found !== current) {
        current = found;
        found?.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
      const rect = found?.getBoundingClientRect();
      const width = modal.current.clientWidth;
      const height = modal.current.clientHeight;
      const { offsetHeight: ph, offsetWidth: pw } = popup;
      const padding = 14;
      let x = (width - pw) / 2;
      let y = (height - ph) / 2;
      frame.hidden = !rect;
      if (rect) {
        const left = Math.max(5, rect.left - 4);
        const right = Math.min(width - 5, rect.right + 4);
        const top = Math.max(5, rect.top - 4);
        const bottom = Math.min(height - 5, rect.bottom + 4);
        const side = left > pw + padding * 2 || right + pw + padding * 2 < width;
        if (side) {
          x = left > pw + padding * 2 ? left - pw - padding : right + padding;
          y = (top + bottom - ph) / 2;
        } else {
          x = (left + right - pw) / 2;
          y = height - bottom >= top ? bottom + padding : top - ph - padding;
        }
        Object.assign(frame.style, { top: top + 'px', left: left + 'px', width: right - left + 'px', height: bottom - top + 'px' });
      }
      popup.style.left = Math.max(padding, Math.min(width - pw - padding, x)) + 'px';
      popup.style.top = Math.max(padding, Math.min(height - ph - padding, y)) + 'px';
      if (popup.style.visibility === 'hidden') {
        popup.style.visibility = '';
        popup.focus({ preventScroll: true });
      }
    };
    const schedule = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(position);
    };
    const changes = new MutationObserver(schedule);
    changes.observe(main, { childList: true, subtree: true });
    const resize = new ResizeObserver(schedule);
    resize.observe(main);
    resize.observe(popup);
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule);
    // не подсвечиваем заголовок, пока вместо нужного элемента видна заглушка
    frame.hidden = true;
    popup.style.visibility = 'hidden';
    popup.scrollTop = 0;
    position();
    const fallback = setTimeout(() => {
      if (!waiting) return;
      waiting = false;
      schedule();
    }, 400);
    return () => {
      clearTimeout(fallback);
      changes.disconnect();
      resize.disconnect();
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule);
      cancelAnimationFrame(raf);
    };
  }, [step]);

  const last = index === steps.length - 1;
  const pause = () => end(steps.length > 1);
  return (
    <dialog ref={modal} className="site-tour" aria-labelledby="tour-title" onCancel={(e) => { e.preventDefault(); pause(); }}>
      <div ref={mask} className="tour-frame" aria-hidden />
      <section ref={panel} tabIndex={-1} aria-live="polite" className="tour-panel">
        <header>
          <span>{mode === 'hint' ? 'Подсказка' : `Шаг ${index + 1} из ${steps.length}`}</span>
          <Button type="text" title="Закрыть" aria-label="Закрыть экскурсию" icon={<CloseOutlined />} onClick={pause} />
        </header>
        {mode !== 'hint' && <progress value={index + 1} max={steps.length} aria-label="Ход экскурсии" />}
        <h2 id="tour-title">{step.title}</h2>
        <p>{step.text}</p>
        <footer>
          {steps.length > 1 && <Button type="link" onClick={pause}>{mode === 'page' ? 'Закрыть' : 'Позже'}</Button>}
          {index > 0 && <Button onClick={() => move(index - 1)}>Назад</Button>}
          <Button type="primary" onClick={() => last ? end(false) : move(index + 1)}>
            {mode === 'hint' ? 'К инструкции' : last ? 'Готово' : 'Далее'}
          </Button>
        </footer>
      </section>
    </dialog>
  );
}

export function TourProvider({ enabled, role, archived, children }) {
  const { settings, update } = usePreferences();
  const navigate = useNavigate();
  const location = useLocation();
  const [session, setSession] = useState(null);
  const currentPath = session?.steps[session.index]?.path;
  const active = enabled && (currentPath === location.pathname ||
    (currentPath === '/analytics/teachers' && location.pathname.startsWith('/analytics/teachers/')));
  const move = (index, source = session) => {
    const path = source.steps[index].path;
    startTransition(() => {
      setSession({ ...source, index });
      if (location.pathname !== path || (source.mode !== 'page' && location.search)) navigate(path, { replace: true });
    });
  };
  const showHint = (step) => move(0, { steps: [step], mode: 'hint', origin: location });
  const start = (mode, index = 0) => {
    const steps = tourSteps(mode, location.pathname, role, archived);
    if (!steps.length) return;
    if (mode !== 'page') update({ guideSeen: true });
    move(steps[index] ? index : 0, { steps, mode, origin: location });
  };
  const resume = settings.tourPaused?.role === role && settings.tourPaused.archived === archived ? settings.tourPaused : null;
  const end = (pause) => {
    const { origin, mode, index } = session;
    if (mode !== 'page' && mode !== 'hint') update({ tourPaused: pause ? { mode, index, role, archived } : null });
    startTransition(() => {
      setSession(null);
      if (location.pathname !== origin.pathname || origin.search !== location.search) {
        navigate(origin.pathname + origin.search + origin.hash, { replace: true, state: origin.state });
      }
    });
  };
  return (
    <TourContext.Provider value={enabled ? { start, showHint, resume, active, role, archived } : null}>
      {children}
      {active && <Spotlight steps={session.steps} index={session.index} mode={session.mode} move={move} end={end} />}
    </TourContext.Provider>
  );
}

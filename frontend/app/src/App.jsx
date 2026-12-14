import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Result, Button } from 'antd';
import AppLayout from './layout/AppLayout';
import { sections, homePath } from './routes';
import { useSession } from './session/SessionContext';
import { FullScreenSkeleton, PageSkeleton } from './components/Skeletons';
import Forbidden from './pages/Forbidden';
import NotFound from './pages/NotFound';

const Landing = lazy(() => import('./pages/Landing'));
const Profile = lazy(() => import('./pages/Profile'));
const PendingAccess = lazy(() => import('./pages/PendingAccess'));
const pages = {
  overview: lazy(() => import('./pages/Overview')),
  'my-workload': lazy(() => import('./pages/MyWorkload')),
  'my-surveys': lazy(() => import('./pages/Surveys')),
  history: lazy(() => import('./pages/History')),
  analytics: lazy(() => import('./pages/TeacherAnalytics')),
  'work-types': lazy(() => import('./pages/WorkTypes')),
  schools: lazy(() => import('./pages/Schools')),
  users: lazy(() => import('./pages/Users')),
};
const ResponseDetails = lazy(() => import('./pages/ResponseDetails'));
const AnalyticsPage = pages.analytics;

function Guard({ section, narrow, children }) {
  const { role, school } = useSession();
  if (role === 'teacher' && school?.archived && ['my-workload', 'my-surveys'].includes(section)) {
    return <Navigate to="/history" replace />;
  }
  const s = sections.find((x) => x.key === section);
  if (!s.roles.includes(role)) return <Forbidden />;
  return <Suspense fallback={<PageSkeleton narrow={narrow ?? s.narrow} />}>{children}</Suspense>;
}

export default function App() {
  const session = useSession();
  const location = useLocation();

  if (session.status === 'loading') return <FullScreenSkeleton />;
  if (session.status === 'error') {
    return (
      <Result
        status="warning"
        title="Не удалось загрузить профиль"
        subTitle={session.error?.message}
        extra={<Button onClick={session.logout}>Войти заново</Button>}
      />
    );
  }
  if (session.status === 'anonymous') {
    return (
      <Suspense fallback={<FullScreenSkeleton />}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/login" element={<Landing tab="login" />} />
          <Route path="/register" element={<Landing tab="register" />} />
          <Route path="*" element={<Navigate to="/login" replace state={{ from: location.pathname + location.search }} />} />
        </Routes>
      </Suspense>
    );
  }
  if (session.status === 'no-access') {
    return <Suspense fallback={<FullScreenSkeleton />}><PendingAccess /></Suspense>;
  }

  const home = homePath[session.role];
  const from = location.state?.from;
  return (
    <Routes>
      {['/login', '/register'].map((p) => (
        <Route key={p} path={p} element={<Navigate to={from && from !== '/' ? from : home} replace />} />
      ))}
      <Route element={<AppLayout />}>
        <Route path="profile" element={<Suspense fallback={<PageSkeleton narrow />}><Profile /></Suspense>} />
        <Route index element={<Navigate to={home} replace />} />
        {sections.map((s) => {
          const Page = pages[s.key];
          return <Route key={s.key} path={s.path.slice(1)} element={<Guard section={s.key}><Page /></Guard>} />;
        })}
        <Route path="analytics/teachers/:teacherId" element={<Guard section="analytics"><AnalyticsPage /></Guard>} />
        <Route path="history/:responseId" element={<Guard section="history" narrow><ResponseDetails /></Guard>} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

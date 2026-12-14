import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { clearSurveyDrafts, hasSurveyChanges } from '../surveys/drafts';
import { clearWorkloadDrafts, hasWorkloadChanges } from '../pages/workload/storage';
import { authApi } from '../api/endpoints';
import { clearToken, getToken, setToken } from '../api/tokenStore';
import { setUnauthorizedHandler } from '../api/http';

export const ROLE_LABELS = {
  teacher: 'Преподаватель',
  director: 'Директор',
  head: 'Глава',
  group_head: 'Глава группы',
  system_admin: 'Администратор',
};

const SCHOOL_KEY = 'school_id';
const readSchool = () => { try { return localStorage.getItem(SCHOOL_KEY); } catch { return null; } };

// у пользователя с несколькими ролями приоритет имеет управление
function sessionAccess({ roles, schools }) {
  if (roles.includes('system_admin')) return { role: 'system_admin', schools };
  const manager = ['group_head', 'head', 'director'].find((role) => roles.includes(role));
  if (manager && schools.length) return { role: manager, schools };
  const linked = schools.filter((school) => school.teacher_id)
    .map((s) => s.archived ? { ...s, name: `${s.name} · Архив` } : s)
    .sort((a, b) => Number(a.archived) - Number(b.archived));
  if (roles.includes('teacher') && linked.length) return { role: 'teacher', schools: linked };
  return { role: null, schools: [] };
}

const SessionContext = createContext(null);

export function SessionProvider({ children }) {
  const qc = useQueryClient();
  const [token, setTokenState] = useState(getToken);
  const [schoolId, setSchoolIdState] = useState(readSchool);

  const logout = useCallback(() => {
    clearSurveyDrafts();
    clearWorkloadDrafts();
    clearToken();
    setTokenState(null);
    qc.clear();
  }, [qc]);

  useEffect(() => { setUnauthorizedHandler(logout); }, [logout]);

  const sessionQuery = useQuery({
    queryKey: ['session', token],
    enabled: Boolean(token),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    refetchInterval: (q) => q.state.data?.schools.some((s) => s.archived) ? 60_000 : false,
    queryFn: async ({ signal }) => {
      const me = await authApi.me({ signal });
      return { me, ...sessionAccess(me) };
    },
  });

  const login = useCallback(async (loginName, password) => {
    const res = await authApi.login(loginName, password);
    qc.clear();
    clearSurveyDrafts();
    clearWorkloadDrafts();
    setToken(res.access_token);
    setTokenState(res.access_token);
  }, [qc]);

  const register = useCallback(async (body) => {
    await authApi.register(body);
    await login(body.login, body.password);
  }, [login]);

  const setSchoolId = useCallback((id) => {
    setSchoolIdState(id);
    try { localStorage.setItem(SCHOOL_KEY, id); } catch {}
  }, []);

  const refresh = useCallback(() => sessionQuery.refetch(), [sessionQuery]);

  const value = useMemo(() => {
    const base = { login, logout, register };
    if (!token) return { status: 'anonymous', ...base };
    if (sessionQuery.isPending) return { status: 'loading', ...base };
    if (sessionQuery.isError) return { status: 'error', error: sessionQuery.error, ...base };
    const { me, role, schools } = sessionQuery.data;
    if (!role) return { status: 'no-access', user: me, refresh, ...base };
    const school = schools.find((s) => s.id === schoolId) ?? schools[0] ?? null;
    return {
      status: 'ready',
      user: me,
      role,
      roleLabel: ROLE_LABELS[role],
      schools,
      school,
      teacherId: school?.teacher_id ?? null,
      setSchoolId,
      ...base,
      logout: () => {
        if (!(hasSurveyChanges() || hasWorkloadChanges()) || window.confirm('При выходе несохранённые правки в этой вкладке удалятся. Выйти из аккаунта?')) logout();
      },
    };
  }, [token, sessionQuery.isPending, sessionQuery.isError, sessionQuery.error, sessionQuery.data, schoolId, login, logout, register, setSchoolId, refresh]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export const useSession = () => useContext(SessionContext);

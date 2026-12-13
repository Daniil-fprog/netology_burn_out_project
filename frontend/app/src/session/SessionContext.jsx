import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { authApi, schoolsApi, usersApi, workloadApi } from '../api/endpoints';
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

const ok = (p) => p.then(() => true, (e) => { if (e?.status === 403 || e?.status === 404) return false; throw e; });

// /users/me не отдаёт роли: определяем роль по тому, какие запросы backend разрешает
async function detectAccess(me, signal) {
  const schools = await schoolsApi.list({ signal });
  if (await ok(usersApi.get(me.id, { signal }))) {
    return { role: 'system_admin', schools: schools.map((s) => ({ ...s, teacher_id: null })) };
  }
  if (!schools.length) return { role: null, schools: [] };

  const ownTeacher = async (s) => {
    try {
      const res = await schoolsApi.teachers(s.id, { pageSize: 1 }, { signal });
      const t = res.items[0];
      return res.total === 1 && t?.user_id === me.id ? t : null;
    } catch (e) {
      if (e?.status === 403) return null;
      throw e;
    }
  };

  const first = await ownTeacher(schools[0]);
  if (first) {
    const rest = await Promise.all(schools.slice(1).map(ownTeacher));
    return {
      role: 'teacher',
      schools: schools.map((s, i) => ({ ...s, teacher_id: (i ? rest[i - 1] : first)?.id ?? null })),
    };
  }
  const today = dayjs().format('YYYY-MM-DD');
  const seesFact = await ok(workloadApi.daily(schools[0].id, { dateFrom: today, pageSize: 1 }, { signal }));
  return { role: seesFact ? 'head' : 'director', schools: schools.map((s) => ({ ...s, teacher_id: null })) };
}

const SessionContext = createContext(null);

export function SessionProvider({ children }) {
  const qc = useQueryClient();
  const [token, setTokenState] = useState(getToken);
  const [schoolId, setSchoolIdState] = useState(readSchool);

  const logout = useCallback(() => {
    clearToken();
    setTokenState(null);
    qc.clear();
  }, [qc]);

  useEffect(() => { setUnauthorizedHandler(logout); }, [logout]);

  const sessionQuery = useQuery({
    queryKey: ['session', token],
    enabled: Boolean(token),
    staleTime: Infinity,
    queryFn: async ({ signal }) => {
      const me = await authApi.me({ signal });
      return { me, ...(await detectAccess(me, signal)) };
    },
  });

  const login = useCallback(async (loginName, password) => {
    const res = await authApi.login(loginName, password);
    qc.clear();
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
    };
  }, [token, sessionQuery.isPending, sessionQuery.isError, sessionQuery.error, sessionQuery.data, schoolId, login, logout, register, setSchoolId, refresh]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export const useSession = () => useContext(SessionContext);

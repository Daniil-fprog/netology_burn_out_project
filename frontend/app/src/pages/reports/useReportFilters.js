import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useSession } from '../../session/SessionContext';
import { filterKey, filterParams, updateParams } from './filters';

export default function useReportFilters(section) {
  const { school, user } = useSession();
  const [params, setParams] = useSearchParams();
  const key = filterKey(user.id, school?.id, section);
  const effective = useMemo(() => {
    let saved;
    try { saved = localStorage.getItem(key); } catch {}
    return filterParams(section, params, saved);
  }, [key, params, section]);

  const set = (values) => {
    const { next, saved } = updateParams(section, effective, values);
    try {
      if (saved.size) localStorage.setItem(key, saved.toString());
      else localStorage.removeItem(key);
    } catch {}
    setParams(next, { replace: true });
  };
  const get = (name) => effective.get(section === 'logs' ? 'logs-' + name : name) ?? undefined;
  return { get, set, search: effective.toString() };
}

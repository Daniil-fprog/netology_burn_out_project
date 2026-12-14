import { useQueries, useQuery } from '@tanstack/react-query';
import { schoolsApi } from '../api/endpoints';

const pageSize = 200;

export const teacherDirectoryKey = (schoolId) => ['schools', schoolId, 'teachers', 'directory'];

function teacherDirectory(schoolId) {
  return {
    queryKey: teacherDirectoryKey(schoolId),
    enabled: Boolean(schoolId),
    refetchInterval: (q) => q.state.data?.some((teacher) => teacher.restore_on) ? 60_000 : false,
    retry: (failures, error) => ![401, 403, 404].includes(error.status) && failures < 2,
    queryFn: async ({ signal }) => {
      const first = await schoolsApi.teachers(schoolId, { pageSize }, { signal });
      const items = new Map(first.items.map((teacher) => [teacher.id, teacher]));
      for (let page = 2; page <= Math.ceil(first.total / pageSize); page += 1) {
        const result = await schoolsApi.teachers(schoolId, { page, pageSize }, { signal });
        result.items.forEach((teacher) => items.set(teacher.id, teacher));
      }
      return Array.from(items.values());
    },
  };
}

export const useTeacherDirectory = (schoolId) => useQuery(teacherDirectory(schoolId));

export function useColleagues(schoolId, teacherId) {
  return useQuery({
    queryKey: ['schools', schoolId, 'colleagues', teacherId],
    enabled: Boolean(schoolId && teacherId),
    queryFn: async ({ signal }) => {
      const { items, total } = await schoolsApi.colleagues(schoolId, 1, { signal });
      for (let page = 2; items.length < total; page++) {
        const result = await schoolsApi.colleagues(schoolId, page, { signal });
        if (!result.items.length) break;
        items.push(...result.items);
      }
      return items.sort((a, b) => (a.full_name || '').localeCompare(b.full_name || '', 'ru'));
    },
  });
}

export function useProfileIndex(schools) {
  return useQueries({
    queries: schools.map(({ id }) => teacherDirectory(id)),
    combine: (queries) => {
      const profiles = new Map();
      queries.forEach((query, index) => {
        for (const teacher of query.data ?? []) {
          if (teacher.user_id != null) {
            const list = profiles.get(teacher.user_id) ?? [];
            const profile = { ...teacher, school_id: schools[index].id };
            if (teacher.is_active) list.unshift(profile);
            else list.push(profile);
            profiles.set(teacher.user_id, list);
          }
        }
      });
      return {
        profiles,
        pending: queries.some((query) => query.isPending),
        failed: queries.some((query) => query.isError),
        refresh: () => Promise.all(queries.filter((query) => query.isError).map((query) => query.refetch())),
      };
    },
  });
}

export function matchesDirectorySearch(search, ...fields) {
  const normalize = (value) => String(value ?? '').toLocaleLowerCase('ru').replaceAll('ё', 'е');
  const searchable = fields.map(normalize).join(' ');
  return normalize(search).trim().split(/\s+/).every((word) => searchable.includes(word));
}

export function teacherSaveError(error) {
  if (!error.status) return 'Не удалось сохранить профиль. Проверьте соединение и повторите попытку.';
  if (error.status === 409 && error.message?.includes('external_id')) return 'В этой школе уже есть педагог с таким кодом.';
  return error.message || 'Не удалось сохранить профиль.';
}

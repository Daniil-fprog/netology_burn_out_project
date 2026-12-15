import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  analyticsApi, schoolsApi, surveysApi, usersApi, workloadApi, workTypesApi,
} from './endpoints';

export const useWorkTypes = ({ includeArchived = false } = {}) => useQuery({
  queryKey: ['work-types', { includeArchived }],
  queryFn: ({ signal }) => workTypesApi.list({ includeArchived }, { signal }),
  staleTime: 10 * 60_000,
});

export const useWorkTypeMutations = () => {
  const qc = useQueryClient();
  const onSuccess = () => qc.invalidateQueries({ queryKey: ['work-types'] });
  return {
    save: useMutation({
      mutationFn: ({ id, body }) => (id ? workTypesApi.update(id, body) : workTypesApi.create(body)),
      onSuccess,
    }),
    archive: useMutation({ mutationFn: (id) => workTypesApi.archive(id), onSuccess }),
    restore: useMutation({ mutationFn: (id) => workTypesApi.update(id, { is_active: true }), onSuccess }),
  };
};

export const useSchools = () => useQuery({
  queryKey: ['schools-list'],
  queryFn: ({ signal }) => schoolsApi.list({ signal }),
  staleTime: 5 * 60_000,
});

export const useTeachers = (schoolId, params, { enabled = true } = {}) => useQuery({
  queryKey: ['schools', schoolId, 'teachers', params],
  refetchInterval: (q) => q.state.data?.items.some((t) => t.restore_on) ? 60_000 : false,
  queryFn: ({ signal }) => schoolsApi.teachers(schoolId, params, { signal }),
  enabled: Boolean(schoolId) && enabled,
  placeholderData: keepPreviousData,
});

export const useAllTeachers = (schoolId, opts) => useTeachers(schoolId, { page: 1, pageSize: 200 }, opts);

export function useSchoolAdmin() {
  const qc = useQueryClient();
  return {
    createSchool: useMutation({
      mutationFn: (body) => schoolsApi.create(body),
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: ['schools-list'] });
        qc.invalidateQueries({ queryKey: ['session'] });
      },
    }),
    changePeriod: useMutation({
      mutationFn: ({ schoolId, teacherId, action, body }) => schoolsApi.changePeriod(schoolId, teacherId, action, body),
      onSuccess: () => qc.invalidateQueries(),
    }),
    transfer: useMutation({
      mutationFn: ({ schoolId, teacherId, body }) => schoolsApi.transfer(schoolId, teacherId, body),
      onSuccess: () => qc.invalidateQueries(),
    }),
    createTeacher: useMutation({
      mutationFn: ({ schoolId, body }) => schoolsApi.createTeacher(schoolId, body),
      onSuccess: (_, { schoolId }) => qc.invalidateQueries({ queryKey: ['schools', schoolId, 'teachers'] }),
    }),
  };
}

export function useUserAccess(userId) {
  const qc = useQueryClient();
  const roleKey = ['users', userId, 'roles'];
  const schoolKey = ['users', userId, 'schools'];
  const roles = useQuery({
    queryKey: roleKey,
    queryFn: ({ signal }) => usersApi.roles(userId, { signal }),
    staleTime: 0,
  });
  const memberships = useQuery({
    queryKey: schoolKey,
    queryFn: ({ signal }) => usersApi.schoolIds(userId, { signal }),
    staleTime: 0,
  });
  const refresh = (key) => Promise.all([
    qc.invalidateQueries({ queryKey: key }),
    qc.invalidateQueries({ queryKey: ['session'] }),
  ]);
  const grant = useMutation({
    mutationFn: (role) => usersApi.grantRole(userId, role),
    onSettled: () => refresh(roleKey),
  });
  const revoke = useMutation({
    mutationFn: (role) => usersApi.revokeRole(userId, role),
    onSettled: () => refresh(roleKey),
  });
  const addMember = useMutation({
    mutationFn: (schoolId) => schoolsApi.addMember(schoolId, { user_id: userId }),
    onSettled: () => refresh(schoolKey),
  });
  const removeMember = useMutation({
    mutationFn: (schoolId) => schoolsApi.removeMember(schoolId, userId),
    onSettled: () => refresh(schoolKey),
  });
  return { roles, memberships, grant, revoke, addMember, removeMember };
}

export const useUsers = ({ enabled = false } = {}) => useQuery({
  queryKey: ['users'],
  queryFn: ({ signal }) => usersApi.list({ signal }),
  enabled: Boolean(enabled),
  staleTime: 30_000,
});

export const useDailyRange = (schoolId, { dateFrom, dateTo, teacherId, sort = 'date_asc', page = 1, pageSize = 200 }, { enabled = true } = {}) => useQuery({
  queryKey: ['schools', schoolId, 'daily', { dateFrom, dateTo, teacherId, sort, page, pageSize }],
  queryFn: ({ signal }) => workloadApi.daily(schoolId, { dateFrom, dateTo, teacherId, sort, page, pageSize }, { signal }),
  enabled: Boolean(schoolId && dateFrom) && enabled,
  placeholderData: keepPreviousData,
  staleTime: 30_000,
});

export function useSaveDay(schoolId) {
  const qc = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: ({ recordId, body, version }) => (recordId
      ? workloadApi.patch(schoolId, recordId, body, version)
      : workloadApi.create(schoolId, body)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['schools', schoolId] }),
  });
}

export const useSurveyList = (schoolId, { catalog = false, enabled = true } = {}) => useQuery({
  queryKey: ['schools', schoolId, 'surveys', catalog ? 'catalog' : 'today'],
  queryFn: ({ signal }) => surveysApi.list(schoolId, { signal, query: { catalog } }),
  enabled: Boolean(schoolId) && enabled,
  staleTime: catalog ? 60 * 60_000 : 0,
  refetchOnWindowFocus: !catalog,
  refetchInterval: catalog ? false : (query) => {
    const until = Date.parse(query.state.data?.[0]?.available_until);
    return until > Date.now() ? until - Date.now() + 100 : 60_000;
  },
});

export const useSurvey = (schoolId, code, version) => useQuery({
  queryKey: ['schools', schoolId, 'surveys', code, version ?? 'current'],
  queryFn: ({ signal }) => (version
    ? surveysApi.version(schoolId, code, version, { signal })
    : surveysApi.get(schoolId, code, { signal })),
  enabled: Boolean(schoolId && code),
  staleTime: 60 * 60_000,
});

export const useSurveyResponses = (schoolId, params, { enabled = true } = {}) => useQuery({
  queryKey: ['schools', schoolId, 'survey-responses', params],
  queryFn: ({ signal }) => surveysApi.responses(schoolId, params, { signal }),
  enabled: Boolean(schoolId) && enabled,
  placeholderData: keepPreviousData,
});

const nlpPending = (r) => r?.text_analyses?.some((a) => a.status === 'pending' || a.status === 'processing');

export const useSurveyResponse = (schoolId, id) => useQuery({
  queryKey: ['schools', schoolId, 'survey-responses', 'one', id],
  queryFn: ({ signal }) => surveysApi.response(schoolId, id, { signal }),
  enabled: Boolean(schoolId && id),
  refetchInterval: (q) => (nlpPending(q.state.data) ? 4000 : false),
});

export function useSaveSurveyResponse(schoolId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ responseId, surveyCode, surveyVersion, answers, submit }) => {
      // answers не переданы — отправляем сохранённый черновик как есть
      const saved = responseId
        ? (answers ? await surveysApi.correct(schoolId, responseId, { description: 'Правка черновика', answers }) : { id: responseId })
        : await surveysApi.create(schoolId, {
          survey_code: surveyCode, survey_version: surveyVersion, source: 'web_form', consent_given: true, answers,
        });
      return submit ? surveysApi.setStatus(schoolId, saved.id, 'approved') : saved;
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['schools', schoolId, 'survey-responses'] });
      qc.invalidateQueries({ queryKey: ['schools', schoolId, 'analytics'] });
    },
  });
}

export function useWithdrawResponse(schoolId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }) => surveysApi.withdraw(schoolId, id, action),
    onSuccess: (item) => {
      qc.setQueryData(['schools', schoolId, 'survey-responses', 'one', item.id], item);
      return qc.invalidateQueries({ queryKey: ['schools', schoolId] });
    },
  });
}

export function useDeactivateResponse(schoolId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id) => surveysApi.setStatus(schoolId, id, 'deactivated'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['schools', schoolId] }),
  });
}

export const useCompletion = (schoolId, params, { enabled = true } = {}) => useQuery({
  queryKey: ['schools', schoolId, 'analytics', 'completion', params],
  queryFn: ({ signal }) => analyticsApi.completion(schoolId, params, { signal }),
  enabled: Boolean(schoolId && params.dateFrom) && enabled,
  placeholderData: keepPreviousData,
});

export const useWorkloadAndWellbeing = (schoolId, teacherId, params) => useQuery({
  queryKey: ['schools', schoolId, 'analytics', 'ww', teacherId, params],
  queryFn: ({ signal }) => analyticsApi.workloadAndWellbeing(schoolId, teacherId, params, { signal }),
  enabled: Boolean(schoolId && teacherId && params.dateFrom),
  placeholderData: keepPreviousData,
});

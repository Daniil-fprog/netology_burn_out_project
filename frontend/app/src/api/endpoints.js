import { request } from './http';

const V1 = '/api/v1';
const school = (schoolId) => `${V1}/schools/${schoolId}`;

export const authApi = {
  login: (login, password) => request('POST', `${V1}/users/login`, { body: { login, password } }),
  register: (body) => request('POST', `${V1}/users/register`, { body }),
  me: (opts) => request('GET', `${V1}/users/me`, opts),
};

export const usersApi = {
  roles: (id, opts) => request('GET', `${V1}/users/${id}/roles`, opts),
  grantRole: (id, role) => request('POST', `${V1}/users/${id}/roles`, { body: { role } }),
  schoolIds: (id, opts) => request('GET', `${V1}/users/${id}/schools`, opts),
  revokeRole: (id, role) => request('DELETE', `${V1}/users/${id}/roles/${role}`),
  list: (opts) => request('GET', `${V1}/users/`, opts),
  get: (id, opts) => request('GET', `${V1}/users/${id}`, opts),
};

export const schoolsApi = {
  colleagues: (schoolId, page, opts) => request('GET', `${school(schoolId)}/colleagues`, {
    ...opts, query: { page, page_size: 200 },
  }),
  list: (opts) => request('GET', `${V1}/schools`, opts),
  create: (body) => request('POST', `${V1}/schools`, { body }),
  teachers: (schoolId, { subject, page = 1, pageSize = 50 } = {}, opts) => request('GET', `${school(schoolId)}/teachers`, {
    ...opts, query: { subject, page, page_size: pageSize },
  }),
  changePeriod: (schoolId, teacherId, action, body) => request('POST', `${school(schoolId)}/teachers/${teacherId}/${action}`, { body }),
  transfer: (schoolId, teacherId, body) => request('POST', `${school(schoolId)}/teachers/${teacherId}/transfer`, { body }),
  createTeacher: (schoolId, body) => request('POST', `${school(schoolId)}/teachers`, { body }),
  removeMember: (schoolId, id) => request('DELETE', `${school(schoolId)}/members/${id}`),
  addMember: (schoolId, body) => request('POST', `${school(schoolId)}/members`, { body }),
};

export const workTypesApi = {
  list: ({ includeArchived = false } = {}, opts) => request('GET', `${V1}/work-types`, { ...opts, query: { include_archived: includeArchived } }),
  create: (body) => request('POST', `${V1}/work-types`, { body }),
  update: (id, body) => request('PATCH', `${V1}/work-types/${id}`, { body }),
  archive: (id) => request('POST', `${V1}/work-types/${id}/archive`),
};

export const workloadApi = {
  daily: (schoolId, { teacherId, dateFrom, dateTo, sort, page = 1, pageSize = 50 } = {}, opts) => request('GET', `${school(schoolId)}/workload/daily`, {
    ...opts, query: { teacher_id: teacherId, date_from: dateFrom, date_to: dateTo, sort, page, page_size: pageSize },
  }),
  create: (schoolId, body) => request('POST', `${school(schoolId)}/workload/daily`, { body }),
  patch: (schoolId, recordId, body, ifMatch) => request('PATCH', `${school(schoolId)}/workload/daily/${recordId}`, { body, ifMatch }),
};

export const surveysApi = {
  list: (schoolId, opts) => request('GET', `${school(schoolId)}/surveys`, opts),
  get: (schoolId, code, opts) => request('GET', `${school(schoolId)}/surveys/${code}`, opts),
  version: (schoolId, code, version, opts) => request('GET', `${school(schoolId)}/surveys/${code}/versions/${version}`, opts),
  responses: (schoolId, { teacherId, surveyCode, status, dateFrom, dateTo, page = 1, pageSize = 20 } = {}, opts) => request('GET', `${school(schoolId)}/survey-responses`, {
    ...opts, query: { teacher_id: teacherId, survey_code: surveyCode, status, date_from: dateFrom, date_to: dateTo, page, page_size: pageSize },
  }),
  response: (schoolId, id, opts) => request('GET', `${school(schoolId)}/survey-responses/${id}`, opts),
  create: (schoolId, body) => request('POST', `${school(schoolId)}/survey-responses`, { body }),
  correct: (schoolId, id, body) => request('POST', `${school(schoolId)}/survey-responses/${id}/corrections`, { body }),
  withdraw: (schoolId, id, action) => request('POST', `${school(schoolId)}/survey-responses/${id}/${action}`),
  setStatus: (schoolId, id, status) => request('POST', `${school(schoolId)}/survey-responses/${id}/approve`, { body: { status } }),
  export: (schoolId, { format, dateFrom, dateTo, teacherId, surveyCode, status }) => request('GET', `${school(schoolId)}/surveys/exports`, {
    query: { format, layout: format === 'xlsx' ? undefined : 'report', date_from: dateFrom, date_to: dateTo, teacher_id: teacherId, survey_code: surveyCode, status }, responseType: 'blob',
  }),
};

export const analyticsApi = {
  completion: (schoolId, { dateFrom, dateTo, teacherId }, opts) => request('GET', `${school(schoolId)}/survey-analytics/completion`, {
    ...opts, query: { date_from: dateFrom, date_to: dateTo, teacher_id: teacherId },
  }),
  workloadAndWellbeing: (schoolId, teacherId, { dateFrom, dateTo }, opts) => request('GET', `${school(schoolId)}/teachers/${teacherId}/workload-and-wellbeing`, {
    ...opts, query: { date_from: dateFrom, date_to: dateTo },
  }),
};

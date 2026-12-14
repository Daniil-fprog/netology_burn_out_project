import { ApiError } from './errors';
import { getToken, clearToken } from './tokenStore';

// __API_MODE__ задаётся в vite.config.js: mock — заглушки, real — backend
export const API_MODE = __API_MODE__;
const BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '';

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

function buildQuery(query) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v === undefined || v === null || v === '') continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

function errorMessage(payload, status) {
  const detail = payload?.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) return detail.map((d) => d.msg).join('; ');
  return `Ошибка сервера (${status})`;
}

async function realFetch({ method, path, query, body, token, signal, responseType, ifMatch }) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (ifMatch != null) headers['If-Match'] = `"${ifMatch}"`;
  let payload = body;
  if (body !== undefined && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${BASE_URL}${path}${buildQuery(query)}`, { method, headers, body: payload, signal });
  if (res.status === 204 || res.status === 205) return null;
  const isJson = res.headers.get('content-type')?.includes('application/json');
  if (!res.ok) {
    const data = isJson ? await res.json() : null;
    throw new ApiError(res.status, errorMessage(data, res.status), data);
  }
  if (responseType === 'blob') return res.blob();
  return isJson ? res.json() : res.blob();
}

export async function request(method, path, { query, body, signal, responseType, ifMatch } = {}) {
  const token = getToken();
  try {
    if (__API_MODE__ === 'mock') {
      const { mockFetch } = await import('./mock/router');
      return await mockFetch({ method, path, query, body, token, responseType, ifMatch });
    }
    return await realFetch({ method, path, query, body, token, signal, responseType, ifMatch });
  } catch (e) {
    if (e instanceof ApiError && e.status === 401 && token) {
      clearToken();
      onUnauthorized();
    }
    throw e;
  }
}

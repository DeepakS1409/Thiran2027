const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/+$/, '');
const BACKEND_ORIGIN = API_BASE.startsWith('http')
  ? API_BASE.replace(/\/api$/i, '')
  : '';

async function request(path, options = {}) {
  const token = localStorage.getItem('thiran_token');
  const headers = { ...(options.headers || {}) };

  if (!(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const api = {
  get: (path) => request(path),
  post: (path, body) =>
    request(path, {
      method: 'POST',
      body: body instanceof FormData ? body : JSON.stringify(body),
    }),
  put: (path, body) =>
    request(path, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  delete: (path) => request(path, { method: 'DELETE' }),
};

export async function fetchProtectedImageUrl(imagePath) {
  if (!imagePath) return '';
  const url = imagePath.startsWith('http') ? imagePath : `${BACKEND_ORIGIN}${imagePath}`;
  const token = localStorage.getItem('thiran_token');
  const res = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) return '';
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

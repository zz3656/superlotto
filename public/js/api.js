// 后端 API 客户端。PIN 存在 localStorage，随写请求发送。

const state = {
  pin: localStorage.getItem('sl-pin') || '',
};

export function getPin() {
  return state.pin;
}

export function setPin(pin) {
  state.pin = pin || '';
  if (pin) localStorage.setItem('sl-pin', pin);
  else localStorage.removeItem('sl-pin');
}

async function request(path, { method = 'GET', body, params } = {}) {
  const url = new URL(path, location.origin);
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
    }
  }
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (state.pin) headers['x-access-pin'] = state.pin;

  const res = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok || !payload || payload.ok === false) {
    const message = payload?.error || `请求失败（${res.status}）`;
    const error = new Error(message);
    error.status = res.status;
    throw error;
  }
  return payload;
}

export const api = {
  overview: () => request('/api/overview'),
  draws: (params) => request('/api/draws', { params }),
  draw: (issue) => request(`/api/draws/${encodeURIComponent(issue)}`),
  stats: (window) => request('/api/stats', { params: { window } }),
  rules: (issue) => request('/api/rules', { params: { issue } }),
  members: () => request('/api/members'),
  addMember: (name) => request('/api/members', { method: 'POST', body: { name } }),
  removeMember: (name) => request(`/api/members/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  tickets: (params) => request('/api/tickets', { params }),
  saveTicket: (ticket) => request('/api/tickets', { method: 'POST', body: ticket }),
  deleteTicket: (id) => request(`/api/tickets/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  generate: (body) => request('/api/generate', { method: 'POST', body }),
  evaluate: (body) => request('/api/evaluate', { method: 'POST', body }),
  combos: (body) => request('/api/tools/combos', { method: 'POST', body }),
  sync: (full = false) => request('/api/sync', { method: 'POST', body: { full } }),
};

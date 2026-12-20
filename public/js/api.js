// 后端 API 客户端。会话靠 HttpOnly Cookie，前端不接触令牌。

let onUnauthorized = null;
export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

/* 当前彩种：所有请求都自动带上 ?game=（双色球 ssq / 大乐透 dlt），默认双色球 */
let currentGame = (() => {
  try {
    return localStorage.getItem('sl-game-v2') === 'dlt' ? 'dlt' : 'ssq';
  } catch {
    return 'ssq';
  }
})();

export function getGame() {
  return currentGame;
}

export function setGame(game) {
  currentGame = game === 'dlt' ? 'dlt' : 'ssq';
  try {
    localStorage.setItem('sl-game-v2', currentGame);
  } catch {
    /* 忽略存储失败 */
  }
  return currentGame;
}

async function request(path, { method = 'GET', body, params, raw = false } = {}) {
  const url = new URL(path, location.origin);
  if (!url.searchParams.has('game')) url.searchParams.set('game', currentGame);
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
    }
  }
  const headers = {};
  if (method !== 'GET' && method !== 'HEAD') headers['content-type'] = 'application/json';

  const res = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
    cache: 'no-store',
  });

  if (raw) return res;

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok || !payload || payload.ok === false) {
    const error = new Error(payload?.error || `请求失败（${res.status}）`);
    error.status = res.status;
    error.needLogin = Boolean(payload?.needLogin) || res.status === 401;
    if (error.needLogin && onUnauthorized) onUnauthorized(error);
    throw error;
  }
  return payload;
}

export const api = {
  /* 公共 */
  overview: () => request('/api/overview'),
  draws: (params) => request('/api/draws', { params }),
  draw: (issue) => request(`/api/draws/${encodeURIComponent(issue)}`),
  stats: (window) => request('/api/stats', { params: { window } }),
  rules: (issue) => request('/api/rules', { params: { issue } }),
  generate: (body) => request('/api/generate', { method: 'POST', body }),
  evaluate: (body) => request('/api/evaluate', { method: 'POST', body }),
  combos: (body) => request('/api/tools/combos', { method: 'POST', body }),
  sync: (full = false) => request('/api/sync', { method: 'POST', body: { full } }),

  /* 预测 */
  predictions: () => request('/api/predictions'),
  runPrediction: () => request('/api/predictions/run', { method: 'POST' }),

  /* 账号 */
  authMe: () => request('/api/auth/me'),
  login: (username, password) => request('/api/auth/login', { method: 'POST', body: { username, password } }),
  register: (username, password, code) =>
    request('/api/auth/register', { method: 'POST', body: { username, password, code } }),
  logout: () => request('/api/auth/logout', { method: 'POST' }),
  changePassword: (currentPassword, newPassword) =>
    request('/api/auth/password', { method: 'POST', body: { currentPassword, newPassword } }),

  /* 我的号码 */
  tickets: (params) => request('/api/tickets', { params }),
  saveTicket: (ticket) => request('/api/tickets', { method: 'POST', body: ticket }),
  updateTicket: (id, patch) => request(`/api/tickets/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }),
  deleteTicket: (id) => request(`/api/tickets/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  mySummary: () => request('/api/me/summary'),
  exportUrl: () => new URL(`/api/me/export.csv?game=${encodeURIComponent(currentGame)}`, location.origin).toString(),

  /* 管理员 */
  adminUsers: () => request('/api/admin/users'),
  adminCreate: (username, password, role) =>
    request('/api/admin/users', { method: 'POST', body: { username, password, role } }),
  adminReset: (id, password) => request(`/api/admin/users/${id}/reset`, { method: 'POST', body: { password } }),
  adminRole: (id, role) => request(`/api/admin/users/${id}/role`, { method: 'POST', body: { role } }),
  adminDelete: (id) => request(`/api/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  backupUrl: () => new URL('/api/admin/backup', location.origin).toString(),
  restoreBackup: (bundle) => request('/api/admin/restore', { method: 'POST', body: bundle }),
};

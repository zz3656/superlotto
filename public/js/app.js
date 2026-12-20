// 应用外壳：路由、全局状态、动作分发、登录态。
import { api, setUnauthorizedHandler, getGame, setGame } from './api.js';
import * as util from './util.js';
import * as ui from './ui.js';
import { h, el, esc } from './util.js';

import * as pageHome from './pages/home.js';
import * as pagePick from './pages/pick.js';
import * as pageStats from './pages/stats.js';
import * as pagePredict from './pages/predict.js';
import * as pageMine from './pages/mine.js';
import * as pageRules from './pages/rules.js';
import * as pageDraw from './pages/draw.js';
import * as pageLogin from './pages/login.js';

const PAGES = {
  home: pageHome,
  pick: pagePick,
  stats: pageStats,
  predict: pagePredict,
  mine: pageMine,
  rules: pageRules,
  draw: pageDraw,
  login: pageLogin,
};

const ROUTES = [
  { re: /^\/?$/, page: 'home', name: 'home' },
  { re: /^\/home$/, page: 'home', name: 'home' },
  { re: /^\/pick$/, page: 'pick', name: 'pick' },
  { re: /^\/predict$/, page: 'predict', name: 'predict' },
  { re: /^\/stats$/, page: 'stats', name: 'stats' },
  { re: /^\/mine$/, page: 'mine', name: 'mine' },
  { re: /^\/rules$/, page: 'rules', name: 'rules' },
  { re: /^\/login$/, page: 'login', name: '' },
  { re: /^\/draw\/(\d+)$/, page: 'draw', name: 'home', params: (m) => ({ issue: m[1] }) },
];

const view = document.getElementById('view');
const titleEl = document.getElementById('page-title');
const subEl = document.getElementById('page-sub');
const toastEl = document.getElementById('toast');
const tabbar = document.getElementById('tabbar');
const userChip = document.getElementById('user-chip');
const gameSwitchBtn = document.getElementById('game-switch-btn');
const gameSwitchLabel = document.getElementById('game-switch-label');
const gameMenu = document.getElementById('game-menu');

const state = {
  overview: null,
  user: null,
  auth: null,
  game: getGame(),
  games: [],
  busy: false,
};

/** 同一台设备换人登录时，把 Service Worker 里缓存的接口数据清掉，避免看到上一个人的号码 */
async function clearCaches() {
  try {
    if (typeof caches === 'undefined') return;
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
  } catch {
    /* 忽略 */
  }
}

let actions = {};
let toastTimer = null;
let renderToken = 0;

export function toast(message, ms = 2000) {
  toastEl.textContent = message;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
}

function nav(hash) {
  if (location.hash === hash) {
    render();
    return;
  }
  location.hash = hash;
}

function register(name, fn) {
  actions[name] = fn;
}

function parseRoute() {
  const raw = location.hash.replace(/^#/, '') || '/home';
  const [rawPath, rawQuery] = raw.split('?');
  const query = new URLSearchParams(rawQuery || '');
  for (const route of ROUTES) {
    const m = rawPath.match(route.re);
    if (m) return { page: route.page, name: route.name, params: { ...(route.params ? route.params(m) : {}), query } };
  }
  return { page: 'home', name: 'home', params: { query } };
}

export async function loadOverview(force = false) {
  if (state.overview && !force) return state.overview;
  state.overview = await api.overview();
  if (Array.isArray(state.overview.games) && state.overview.games.length) state.games = state.overview.games;
  renderGameSwitcher();
  if (state.overview.user) setUser(state.overview.user, { silent: true });
  return state.overview;
}

function setUser(user, { silent = false } = {}) {
  const prevId = state.user?.id || null;
  state.user = user || null;
  if ((user?.id || null) !== prevId) clearCaches();
  if (user) {
    userChip.textContent = user.username;
    userChip.setAttribute('aria-label', `账号：${user.username}`);
    userChip.dataset.state = 'in';
    userChip.classList.add('chip-user-on');
  } else {
    userChip.textContent = '登录';
    userChip.setAttribute('aria-label', '登录或注册');
    userChip.dataset.state = 'out';
    userChip.classList.remove('chip-user-on');
  }
  if (!silent) state.overview = null;
}

const ctx = {
  state,
  api,
  util,
  ui,
  h,
  nav,
  toast,
  register,
  loadOverview,
  setUser,
  setTitle(title, sub = '') {
    titleEl.textContent = title;
    subEl.textContent = sub;
  },
  requireLogin(next) {
    if (state.user) return true;
    const raw = next || location.hash || '#/home';
    const target = raw.startsWith('#/login') ? '#/home' : raw;
    toast('请先登录');
    nav(`#/login?next=${encodeURIComponent(target)}`);
    return false;
  },
  async refreshAuth() {
    const res = await api.authMe();
    setUser(res.user, { silent: true });
    return res.user;
  },
};

/* 任何请求返回 401 时统一切到登录页 */
setUnauthorizedHandler((err) => {
  if (!state.user) return;
  setUser(null);
  state.overview = null;
  toast(err.message || '登录已过期，请重新登录');
  const next = location.hash && location.hash.startsWith('#/login') ? '' : `?next=${encodeURIComponent(location.hash || '#/mine')}`;
  if (!location.hash.startsWith('#/login')) location.hash = `#/login${next}`;
});

function applyTheme(pref) {
  const dark = pref === 'auto' ? matchMedia('(prefers-color-scheme: dark)').matches : pref === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if ((localStorage.getItem('sl-theme') || 'auto') === 'auto') applyTheme('auto');
});

const FALLBACK_GAMES = [
  { key: 'ssq', short: '双色球' },
  { key: 'dlt', short: '大乐透' },
];

function gamesList() {
  return state.games && state.games.length ? state.games : FALLBACK_GAMES;
}

function currentGameLabel(game = state.game) {
  return gamesList().find((g) => g.key === game)?.short || (game === 'dlt' ? '大乐透' : '双色球');
}

function closeGameMenu({ focus = false } = {}) {
  if (!gameMenu || !gameSwitchBtn) return;
  gameMenu.hidden = true;
  gameSwitchBtn.setAttribute('aria-expanded', 'false');
  if (focus) gameSwitchBtn.focus();
}

function renderGameSwitcher() {
  if (!gameSwitchBtn || !gameMenu || !gameSwitchLabel) return;
  const label = currentGameLabel();
  gameSwitchLabel.textContent = label;
  gameSwitchBtn.setAttribute('aria-label', `切换彩种，当前：${label}`);
  gameMenu.replaceChildren(
    ...gamesList().map((g) =>
      el(h`<button type="button" class="game-menu-item" role="menuitemradio" data-game="${g.key}"
        aria-checked="${g.key === state.game ? 'true' : 'false'}">
        <span>${g.short || g.name || g.key}</span>
        <span class="game-menu-check" aria-hidden="true">${g.key === state.game ? '✓' : ''}</span>
      </button>`)
    )
  );
}

function toggleGameMenu(force) {
  if (!gameMenu || !gameSwitchBtn) return;
  const open = force === undefined ? gameMenu.hidden : Boolean(force);
  gameMenu.hidden = !open;
  gameSwitchBtn.setAttribute('aria-expanded', String(open));
  if (open) {
    const active = gameMenu.querySelector('[aria-checked="true"]') || gameMenu.querySelector('[role="menuitemradio"]');
    if (active) active.focus();
  }
}

function switchGame(game) {
  const restoreFocus = Boolean(gameMenu?.contains(document.activeElement));
  if (!gamesList().some((g) => g.key === game) || game === state.game) {
    closeGameMenu();
    if (restoreFocus) gameSwitchBtn?.focus({ preventScroll: true });
    return;
  }
  state.game = setGame(game);
  state.overview = null;
  closeGameMenu();
  renderGameSwitcher();
  if (restoreFocus) gameSwitchBtn?.focus({ preventScroll: true });
  toast(`已切换到 ${currentGameLabel()}`, 1200);
  if (location.hash.startsWith('#/draw/')) location.hash = '#/home';
  else render();
}

async function render() {
  const { page, name, params } = parseRoute();

  // 全站默认要求登录：未登录只能停在登录页
  if (!state.user && page !== 'login') {
    const target = location.hash && !location.hash.startsWith('#/login') ? location.hash : '#/home';
    location.hash = `#/login?next=${encodeURIComponent(target)}`;
    return;
  }
  if (state.user && page === 'login') {
    const next = params?.query?.get('next');
    const target = next && next.startsWith('#/') && !next.startsWith('#/login') ? next : '#/home';
    location.hash = target;
    return;
  }

  const token = ++renderToken;
  const mod = PAGES[page] || PAGES.home;
  actions = {};

  for (const tab of tabbar.querySelectorAll('.tab')) {
    if (name && tab.dataset.tab === name) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  document.body.classList.toggle('app-login', page === 'login');
  document.body.classList.remove('app-booting');
  closeGameMenu();
  renderGameSwitcher();

  ctx.setTitle(mod.title || 'SuperLotto 选号台', '');
  view.replaceChildren(
    el(h`<div class="stack" style="gap:12px; padding-top:8px">
      <div class="skeleton" style="width:38%"></div>
      <div class="skeleton" style="width:100%;height:104px"></div>
      <div class="skeleton" style="width:64%"></div>
    </div>`)
  );

  try {
    const result = await mod.render(ctx, params);
    if (token !== renderToken) return;
    let node = result?.node || result;
    if (result?.title !== undefined) ctx.setTitle(result.title, result.sub || '');
    if (!(node instanceof Node)) node = el(node);
    node.classList.add('page-enter');
    view.replaceChildren(node);
    if (result?.onMount) result.onMount(node);
  } catch (err) {
    if (token !== renderToken) return;
    if (err.needLogin) {
      // 会话失效/未登录：回到登录页，不显示一屏错误
      setUser(null);
      const target = location.hash && !location.hash.startsWith('#/login') ? location.hash : '#/home';
      location.hash = `#/login?next=${encodeURIComponent(target)}`;
      return;
    }
    console.error(err);
    document.body.classList.remove('app-booting');
    view.replaceChildren(
      el(h`<div class="stack" style="padding-top:8px">
        <div class="notice notice-bad">
          <div><strong>加载失败</strong><br />${esc(err.message || '未知错误')}</div>
        </div>
        <button class="btn btn-ghost btn-block" data-act="__retry">重试</button>
      </div>`)
    );
    actions.__retry = () => render();
  }
}

/* ------------------------------ 事件分发 ------------------------------ */

view.addEventListener('click', async (event) => {
  const target = event.target.closest('[data-act]');
  if (!target) return;
  const handler = actions[target.dataset.act];
  if (!handler) return;
  if (target.tagName === 'BUTTON' && target.disabled) return;
  try {
    await handler(target.dataset, target, event);
  } catch (err) {
    console.error(err);
    if (!err.needLogin) toast(err.message || '操作失败');
  }
});

view.addEventListener('change', async (event) => {
  const target = event.target.closest('[data-change]');
  if (!target) return;
  const handler = actions[target.dataset.change];
  if (handler) {
    try {
      await handler(target.dataset, target, event);
    } catch (err) {
      if (!err.needLogin) toast(err.message || '操作失败');
    }
  }
});

document.addEventListener('click', async (event) => {
  const globalBtn = event.target.closest('[data-global]');
  if (globalBtn) {
    const kind = globalBtn.dataset.global;
    if (kind === 'theme') {
      const current = localStorage.getItem('sl-theme') || 'auto';
      const next = current === 'auto' ? 'light' : current === 'light' ? 'dark' : 'auto';
      localStorage.setItem('sl-theme', next);
      applyTheme(next);
      toast(next === 'auto' ? '主题跟随系统' : next === 'dark' ? '深色主题' : '浅色主题', 1200);
    } else if (kind === 'size') {
      const large = document.documentElement.dataset.size === 'lg';
      if (large) delete document.documentElement.dataset.size;
      else document.documentElement.dataset.size = 'lg';
      localStorage.setItem('sl-size', large ? 'normal' : 'lg');
      toast(large ? '标准字号' : '大字模式', 1200);
    } else if (kind === 'user') {
      if (state.user) nav('#/mine');
      else nav(`#/login?next=${encodeURIComponent('#/mine')}`);
    }
    return;
  }

  const link = event.target.closest('a[href^="#/"]');
  if (link) {
    event.preventDefault();
    nav(link.getAttribute('href'));
  }
});

window.addEventListener('hashchange', render);

if (gameSwitchBtn && gameMenu) {
  const gameSwitch = document.getElementById('game-switch');
  gameSwitchBtn.addEventListener('click', () => toggleGameMenu());
  gameSwitchBtn.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      toggleGameMenu(true);
    }
  });
  gameMenu.addEventListener('click', (event) => {
    const item = event.target.closest('[role="menuitemradio"][data-game]');
    if (item) switchGame(item.dataset.game);
  });
  gameMenu.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') {
      // 菜单模式下 Tab 直接离开并收起，不把焦点困在菜单项之间
      closeGameMenu();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape'].includes(event.key)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeGameMenu({ focus: true });
      return;
    }
    const items = [...gameMenu.querySelectorAll('[role="menuitemradio"]')];
    const current = items.indexOf(document.activeElement);
    let next = current < 0 ? 0 : current;
    if (event.key === 'ArrowDown') next = (next + 1) % items.length;
    if (event.key === 'ArrowUp') next = (next - 1 + items.length) % items.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = items.length - 1;
    event.preventDefault();
    items[next]?.focus();
  });
  // 键盘 Tab 离开菜单、或焦点被移出顶栏时收起菜单
  gameSwitch?.addEventListener('focusout', () => {
    if (gameMenu.hidden) return;
    requestAnimationFrame(() => {
      if (!gameSwitch.contains(document.activeElement)) closeGameMenu();
    });
  });
  document.addEventListener('click', (event) => {
    if (!gameMenu.hidden && !event.target.closest('#game-switch')) closeGameMenu();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !gameMenu.hidden) closeGameMenu({ focus: true });
  });
}

/* ------------------------------ 启动 ------------------------------ */

(async function boot() {
  state.game = getGame();
  try {
    const me = await api.authMe();
    state.auth = me.auth;
    setUser(me.user, { silent: true });
    if (me.user) await loadOverview(true);
  } catch (err) {
    console.warn('初始化失败', err);
  }
  await render();
  document.body.classList.remove('app-booting');
})();

window.__sl = { state, render, ctx };

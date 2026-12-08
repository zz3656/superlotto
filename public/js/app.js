// 应用外壳：路由、全局状态、动作分发。
import { api, getPin, setPin } from './api.js';
import * as util from './util.js';
import * as ui from './ui.js';
import { h, el } from './util.js';

import * as pageHome from './pages/home.js';
import * as pagePick from './pages/pick.js';
import * as pageStats from './pages/stats.js';
import * as pageMine from './pages/mine.js';
import * as pageRules from './pages/rules.js';
import * as pageDraw from './pages/draw.js';

const PAGES = {
  home: pageHome,
  pick: pagePick,
  stats: pageStats,
  mine: pageMine,
  rules: pageRules,
  draw: pageDraw,
};

const ROUTES = [
  { re: /^\/?$/, page: 'home', name: 'home' },
  { re: /^\/home$/, page: 'home', name: 'home' },
  { re: /^\/pick$/, page: 'pick', name: 'pick' },
  { re: /^\/stats$/, page: 'stats', name: 'stats' },
  { re: /^\/mine$/, page: 'mine', name: 'mine' },
  { re: /^\/rules$/, page: 'rules', name: 'rules' },
  { re: /^\/draw\/(\d+)$/, page: 'draw', name: 'home', params: (m) => ({ issue: m[1] }) },
];

const view = document.getElementById('view');
const titleEl = document.getElementById('page-title');
const subEl = document.getElementById('page-sub');
const toastEl = document.getElementById('toast');
const tabbar = document.getElementById('tabbar');

const state = {
  overview: null,
  member: localStorage.getItem('sl-member') || '我',
  busy: false,
};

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
  for (const route of ROUTES) {
    const m = raw.match(route.re);
    if (m) return { page: route.page, name: route.name, params: route.params ? route.params(m) : {} };
  }
  return { page: 'home', name: 'home', params: {} };
}

export async function loadOverview(force = false) {
  if (state.overview && !force) return state.overview;
  state.overview = await api.overview();
  if (state.overview.members?.length && !state.overview.members.includes(state.member)) {
    state.member = state.overview.members[0];
    localStorage.setItem('sl-member', state.member);
  }
  return state.overview;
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
  setTitle(title, sub = '') {
    titleEl.textContent = title;
    subEl.textContent = sub;
  },
  setMember(name) {
    state.member = name;
    localStorage.setItem('sl-member', name);
  },
};

async function render() {
  const token = ++renderToken;
  const { page, name, params } = parseRoute();
  const mod = PAGES[page] || PAGES.home;
  actions = {};

  for (const tab of tabbar.querySelectorAll('.tab')) {
    if (tab.dataset.tab === name) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }

  ctx.setTitle(mod.title || '大乐透选号台', '');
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
    if (result?.title) ctx.setTitle(result.title, result.sub || '');
    if (!(node instanceof Node)) node = el(node);
    node.classList.add('page-enter');
    view.replaceChildren(node);
    if (result?.onMount) result.onMount(node);
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  } catch (err) {
    if (token !== renderToken) return;
    console.error(err);
    view.replaceChildren(
      el(h`<div class="stack" style="padding-top:8px">
        <div class="notice notice-bad">
          <div>
            <strong>加载失败</strong><br />
            ${err.message || '未知错误'}
          </div>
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
    toast(err.message || '操作失败');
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
      toast(err.message || '操作失败');
    }
  }
});

document.addEventListener('click', async (event) => {
  const globalBtn = event.target.closest('[data-global]');
  if (globalBtn) {
    const kind = globalBtn.dataset.global;
    if (kind === 'theme') {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      localStorage.setItem('sl-theme', next);
      toast(next === 'dark' ? '深色主题' : '浅色主题', 1200);
    } else if (kind === 'size') {
      const large = document.documentElement.dataset.size === 'lg';
      if (large) delete document.documentElement.dataset.size;
      else document.documentElement.dataset.size = 'lg';
      localStorage.setItem('sl-size', large ? 'normal' : 'lg');
      toast(large ? '标准字号' : '大字模式', 1200);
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

/* ------------------------------ 启动 ------------------------------ */

(async function boot() {
  try {
    await loadOverview(true);
  } catch (err) {
    console.warn('overview 加载失败', err);
  }
  await render();
})();

// 便于调试
window.__sl = { state, getPin, setPin, render };

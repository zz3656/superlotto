// 超级大乐透选号台 —— 零依赖 HTTP 服务：静态前端 + JSON API + 定时同步。
import http from 'node:http';
import path from 'node:path';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

import { initStore, store, latestDraw, recentDraws, getDraw, saveTickets, saveSettings, DATA_DIR } from './store.mjs';
import { syncLatest, syncAll } from './sync.mjs';
import { computeStats, statsContext, profile } from './stats.mjs';
import { generate, STRATEGIES, combinationCount, ticketCost, singleTicketOdds, DEFAULT_FILTERS } from './generate.mjs';
import { evaluate, rulesForIssue, rulesSummary, currentRuleset, isHighPool, TOTAL_COMBOS } from './rules.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || '0.0.0.0';
const ACCESS_PIN = process.env.ACCESS_PIN || '';
const SYNC_INTERVAL_MIN = Number(process.env.SYNC_INTERVAL_MIN ?? 15);
const APP_VERSION = JSON.parse(await readFile(path.join(__dirname, '..', 'package.json'), 'utf8')).version;

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const DRAW_WEEKDAYS = [1, 3, 6]; // 周一、周三、周六

/* ------------------------------ 工具 ------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
  });
  res.end(body);
}

function sendError(res, status, message) {
  sendJson(res, status, { ok: false, error: message });
}

async function readBody(req, limit = 96 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('请求体过大');
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error('请求体不是合法 JSON');
  }
}

function nowCST() {
  return new Date(Date.now() + 8 * 3600 * 1000);
}

function ymd(d) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function nextDrawInfo() {
  const now = nowCST();
  const latest = latestDraw();
  for (let offset = 0; offset < 10; offset += 1) {
    const day = new Date(now.getTime() + offset * 86400 * 1000);
    if (!DRAW_WEEKDAYS.includes(day.getUTCDay())) continue;
    const cutoff = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 21, 0, 0));
    const drawAt = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 21, 25, 0));
    if (now.getTime() >= drawAt.getTime()) continue;
    const dateStr = ymd(day);
    const yearOfDraw = Number(dateStr.slice(0, 4)) % 100;
    const latestYear = latest ? Number(latest.d.slice(0, 4)) % 100 : yearOfDraw;
    let issue;
    if (latest && yearOfDraw === latestYear) {
      issue = String(Number(latest.i.slice(0, 2))).padStart(2, '0') + String(Number(latest.i.slice(2)) + 1).padStart(3, '0');
    } else {
      issue = `${String(yearOfDraw).padStart(2, '0')}001`;
    }
    return {
      issue,
      date: dateStr,
      weekday: WEEKDAYS[day.getUTCDay()],
      drawAt: '21:25',
      saleCutoff: '21:00',
      saleOpen: now.getTime() < cutoff.getTime(),
      daysUntil: offset,
      minutesUntilDraw: Math.round((drawAt.getTime() - now.getTime()) / 60000),
    };
  }
  return null;
}

function requirePin(req) {
  if (!ACCESS_PIN) return true;
  const header = req.headers['x-access-pin'];
  return typeof header === 'string' && header === ACCESS_PIN;
}

/* ------------------------------ 视图组装 ------------------------------ */

function drawView(draw) {
  if (!draw) return null;
  const ruleset = rulesForIssue(draw.i);
  const high = isHighPool(ruleset, draw.pb);
  const p = profile(draw.f, draw.b);
  return {
    issue: draw.i,
    date: draw.d,
    weekday: WEEKDAYS[new Date(`${draw.d}T12:00:00Z`).getUTCDay()] ?? '',
    front: draw.f,
    back: draw.b,
    poolBefore: draw.pb,
    poolAfter: draw.pa,
    poolHigh: high,
    ruleset: ruleset.key,
    rulesetLabel: ruleset.label,
    profile: p,
    prizes: (draw.pl || []).map(([name, amount, count]) => ({ name, amount, count })),
  };
}

function overview() {
  const latest = latestDraw();
  const ruleset = currentRuleset();
  return {
    ok: true,
    version: APP_VERSION,
    today: ymd(nowCST()),
    latest: drawView(latest),
    recent: recentDraws(10).map(drawView),
    nextDraw: nextDrawInfo(),
    pool: latest
      ? {
          amount: latest.pb,
          high: isHighPool(ruleset, latest.pb),
          threshold: ruleset.poolThreshold,
          note: isHighPool(ruleset, latest.pb) ? '奖池 ≥ 8 亿，三至七等奖按上浮档计付' : '奖池 < 8 亿，三至七等奖按常规档计付',
        }
      : null,
    rules: { key: ruleset.key, label: ruleset.label, effective: ruleset.effective },
    stats: { draws: store.draws.length, lastSyncAt: store.meta.lastSyncAt, lastSyncStatus: store.meta.lastSyncStatus, lastSyncError: store.meta.lastSyncError },
    pinRequired: Boolean(ACCESS_PIN),
    members: memberList(),
    odds: singleTicketOdds(),
    totalCombos: TOTAL_COMBOS,
  };
}

function memberList() {
  const names = new Set(store.settings.members.map((m) => (typeof m === 'string' ? m : m.name)).filter(Boolean));
  for (const t of store.tickets) if (t.member) names.add(t.member);
  return [...names];
}

function ticketCostOf(t) {
  return (2 + (t.append ? 1 : 0)) * (t.multiple || 1);
}

/* ------------------------------ 路由 ------------------------------ */

async function apiRoute(req, res, url) {
  const { pathname, searchParams } = url;
  const method = req.method || 'GET';

  if (pathname === '/api/health') {
    return sendJson(res, 200, {
      ok: true,
      version: APP_VERSION,
      draws: store.draws.length,
      latest: latestDraw()?.i ?? null,
      lastSyncAt: store.meta.lastSyncAt,
      dataDir: DATA_DIR,
    });
  }

  if (pathname === '/api/overview') return sendJson(res, 200, overview());

  if (pathname === '/api/draws' && method === 'GET') {
    const limit = Math.min(500, Math.max(1, Number(searchParams.get('limit')) || 30));
    const before = searchParams.get('before');
    let list = store.draws;
    if (before) list = list.filter((d) => Number(d.i) < Number(before));
    return sendJson(res, 200, {
      ok: true,
      total: store.draws.length,
      items: list.slice(-limit).reverse().map(drawView),
    });
  }

  if (pathname.startsWith('/api/draws/') && method === 'GET') {
    const issue = pathname.split('/')[3];
    const draw = getDraw(issue);
    if (!draw) return sendError(res, 404, `没有第 ${issue} 期的开奖记录`);
    return sendJson(res, 200, { ok: true, draw: drawView(draw) });
  }

  if (pathname === '/api/stats' && method === 'GET') {
    const windowParam = searchParams.get('window');
    const windowSize = windowParam === 'all' ? 0 : Math.max(10, Math.min(store.draws.length, Number(windowParam) || 100));
    const stats = computeStats(store.draws, windowSize);
    return sendJson(res, 200, { ok: true, stats });
  }

  if (pathname === '/api/rules' && method === 'GET') {
    const issue = searchParams.get('issue');
    return sendJson(res, 200, {
      ok: true,
      rules: rulesSummary(issue || null),
      play: {
        frontRange: [1, 35],
        backRange: [1, 12],
        frontPick: 5,
        backPick: 2,
        basePrice: 2,
        appendPrice: 1,
        drawDays: '每周一、三、六 21:25 开奖，当日 21:00 停售',
        claimWindowDays: 60,
        maxPerTicket: 20000,
        maxPerTicketWithAppend: 30000,
        multipleRange: [2, 99],
      },
    });
  }

  if (pathname === '/api/members' && method === 'GET') {
    return sendJson(res, 200, { ok: true, members: memberList() });
  }

  if (pathname === '/api/members' && method === 'POST') {
    if (!requirePin(req)) return sendError(res, 401, '需要访问 PIN');
    const body = await readBody(req);
    const name = String(body.name || '').trim().slice(0, 16);
    if (!name) return sendError(res, 400, '成员名称不能为空');
    const exists = store.settings.members.some((m) => (typeof m === 'string' ? m : m.name) === name);
    if (!exists) {
      store.settings.members.push({ name, createdAt: new Date().toISOString() });
      await saveSettings();
    }
    return sendJson(res, 200, { ok: true, members: memberList() });
  }

  if (pathname.startsWith('/api/members/') && method === 'DELETE') {
    if (!requirePin(req)) return sendError(res, 401, '需要访问 PIN');
    const name = decodeURIComponent(pathname.split('/')[3] || '');
    store.settings.members = store.settings.members.filter((m) => (typeof m === 'string' ? m : m.name) !== name);
    store.tickets = store.tickets.filter((t) => t.member !== name);
    await Promise.all([saveSettings(), saveTickets()]);
    return sendJson(res, 200, { ok: true, members: memberList() });
  }

  if (pathname === '/api/tickets' && method === 'GET') {
    const member = searchParams.get('member');
    const issueFilter = searchParams.get('issue');
    let list = store.tickets.filter((t) => !member || t.member === member);
    if (issueFilter && issueFilter !== 'all') list = list.filter((t) => t.issue === issueFilter);

    const items = list
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .map((t) => {
        const cost = ticketCostOf(t);
        const draw = t.issue ? getDraw(t.issue) : null;
        // 每注只对照它自己买的那一期：未开奖就显示待开奖，绝不用别的期号去判「未中奖」
        const result = draw ? evaluate({ front: t.front, back: t.back }, draw, { append: t.append, multiple: t.multiple }) : null;
        return { ...t, cost, result, pending: !draw };
      });

    const spent = items.reduce((s, t) => s + t.cost, 0);
    const won = items.reduce((s, t) => s + (t.result?.amount || 0), 0);
    const pendingCount = items.filter((t) => t.pending).length;

    const allIssues = [...new Set(store.tickets.filter((t) => !member || t.member === member).map((t) => t.issue).filter(Boolean))]
      .sort((a, b) => Number(b) - Number(a))
      .map((issue) => ({ issue, drawn: Boolean(getDraw(issue)) }));

    return sendJson(res, 200, {
      ok: true,
      issue: issueFilter || 'all',
      items,
      issues: allIssues,
      summary: { count: items.length, spent, won, net: won - spent, pending: pendingCount },
    });
  }

  if (pathname === '/api/tickets' && method === 'POST') {
    if (!requirePin(req)) return sendError(res, 401, '需要访问 PIN');
    const body = await readBody(req);
    const front = (body.front || []).map(Number).sort((a, b) => a - b);
    const back = (body.back || []).map(Number).sort((a, b) => a - b);
    if (front.length !== 5 || new Set(front).size !== 5 || front.some((n) => n < 1 || n > 35)) {
      return sendError(res, 400, '前区需要 5 个 01-35 之间不重复的号码');
    }
    if (back.length !== 2 || new Set(back).size !== 2 || back.some((n) => n < 1 || n > 12)) {
      return sendError(res, 400, '后区需要 2 个 01-12 之间不重复的号码');
    }
    const member = String(body.member || '我').trim().slice(0, 16) || '我';
    const ticket = {
      id: crypto.randomUUID(),
      member,
      front,
      back,
      append: !!body.append,
      multiple: Math.max(1, Math.min(99, Number(body.multiple) || 1)),
      issue: body.issue ? String(body.issue) : nextDrawInfo()?.issue ?? null,
      note: String(body.note || '').slice(0, 60),
      createdAt: new Date().toISOString(),
    };
    store.tickets.push(ticket);
    if (!store.settings.members.some((m) => (typeof m === 'string' ? m : m.name) === member)) {
      store.settings.members.push({ name: member, createdAt: new Date().toISOString() });
    }
    await Promise.all([saveTickets(), saveSettings()]);
    return sendJson(res, 200, { ok: true, ticket });
  }

  if (pathname.startsWith('/api/tickets/') && method === 'DELETE') {
    if (!requirePin(req)) return sendError(res, 401, '需要访问 PIN');
    const id = pathname.split('/')[3];
    const before = store.tickets.length;
    store.tickets = store.tickets.filter((t) => t.id !== id);
    if (store.tickets.length === before) return sendError(res, 404, '没有这条记录');
    await saveTickets();
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/generate' && method === 'POST') {
    const body = await readBody(req);
    const windowSize = body.window === 'all' ? 0 : Math.max(10, Math.min(store.draws.length, Number(body.window) || 100));
    const ctx = statsContext(store.draws, windowSize);
    if (!ctx.last) return sendError(res, 409, '还没有开奖数据，请先同步');
    const result = generate({
      ctx,
      strategy: body.strategy || 'random',
      count: body.count || 1,
      filters: body.filters || {},
      append: !!body.append,
      multiple: body.multiple || 1,
    });
    return sendJson(res, 200, { ok: true, ...result, strategies: STRATEGIES, filters: DEFAULT_FILTERS });
  }

  if (pathname === '/api/evaluate' && method === 'POST') {
    const body = await readBody(req);
    const issue = String(body.issue || latestDraw()?.i || '');
    const draw = getDraw(issue);
    if (!draw) return sendError(res, 404, `没有第 ${issue} 期的开奖记录`);
    const items = (body.items || []).map((it) => ({
      ...it,
      result: evaluate({ front: it.front.map(Number), back: it.back.map(Number) }, draw, {
        append: !!it.append,
        multiple: it.multiple || 1,
      }),
    }));
    return sendJson(res, 200, { ok: true, issue, draw: drawView(draw), items });
  }

  if (pathname === '/api/tools/combos' && method === 'POST') {
    const body = await readBody(req);
    const combo = combinationCount({
      frontDan: (body.frontDan || []).map(Number),
      frontTuo: (body.frontTuo || []).map(Number),
      backDan: (body.backDan || []).map(Number),
      backTuo: (body.backTuo || []).map(Number),
    });
    const cost = combo.valid
      ? ticketCost({ count: combo.count, append: !!body.append, multiple: body.multiple || 1 })
      : null;
    return sendJson(res, 200, { ok: true, ...combo, cost });
  }

  if (pathname === '/api/sync' && method === 'POST') {
    if (!requirePin(req)) return sendError(res, 401, '需要访问 PIN');
    const body = await readBody(req).catch(() => ({}));
    const result = body.full ? await syncAll() : await syncLatest({ pageSize: 60 });
    return sendJson(res, 200, { ok: result.ok, ...result, total: store.draws.length });
  }

  if (pathname === '/api/strategies' && method === 'GET') {
    return sendJson(res, 200, { ok: true, strategies: STRATEGIES, filters: DEFAULT_FILTERS });
  }

  return sendError(res, 404, '接口不存在');
}

/* ------------------------------ 静态资源 ------------------------------ */

const gzipCache = new Map();

async function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const filePath = path.join(PUBLIC_DIR, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!filePath.startsWith(PUBLIC_DIR)) return sendError(res, 403, '禁止访问');

  let info;
  try {
    info = await stat(filePath);
    if (info.isDirectory()) throw new Error('dir');
  } catch {
    // SPA 回退
    if (!path.extname(rel)) {
      const fallback = path.join(PUBLIC_DIR, 'index.html');
      return serveStatic(req, res, '/index.html');
    }
    return sendError(res, 404, '文件不存在');
  }

  const ext = path.extname(filePath).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const etag = `W/"${info.size.toString(16)}-${info.mtimeMs.toString(16)}"`;
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { etag });
    return res.end();
  }

  // 代码文件一律走协商缓存（ETag），避免升级后浏览器拿着旧脚本跑；
  // 图标等静态图片可以长缓存。
  const immutable = ['.png', '.svg', '.ico', '.woff2'].includes(ext);
  const headers = {
    'content-type': type,
    etag,
    'cache-control': immutable ? 'public, max-age=86400' : 'no-cache',
  };

  const acceptsGzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  const compressible = /^(text|application\/(json|manifest\+json|javascript)|image\/svg)/.test(type);
  if (acceptsGzip && compressible && info.size > 1024) {
    const key = `${filePath}:${info.mtimeMs}:${info.size}`;
    let buf = gzipCache.get(key);
    if (!buf) {
      buf = zlib.gzipSync(await readFile(filePath), { level: 6 });
      if (gzipCache.size > 40) gzipCache.clear();
      gzipCache.set(key, buf);
    }
    headers['content-encoding'] = 'gzip';
    headers['content-length'] = buf.length;
    headers.vary = 'accept-encoding';
    res.writeHead(200, headers);
    return res.end(buf);
  }

  headers['content-length'] = info.size;
  res.writeHead(200, headers);
  createReadStream(filePath).pipe(res);
}

/* ------------------------------ 启动 ------------------------------ */

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      await apiRoute(req, res, url);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendError(res, 405, '不支持的方法');
    await serveStatic(req, res, url.pathname);
  } catch (err) {
    console.error('[error]', req.method, url.pathname, err);
    if (!res.headersSent) sendError(res, 500, String(err.message || err));
    else res.end();
  }
});

await initStore();

server.listen(PORT, HOST, () => {
  console.log(`超级大乐透选号台 v${APP_VERSION}`);
  console.log(`  监听 http://${HOST}:${PORT}`);
  console.log(`  数据目录 ${DATA_DIR}（${store.draws.length} 期开奖记录${store.meta.seeded ? '，已从内置种子初始化' : ''}）`);
  console.log(`  最新一期 ${latestDraw()?.i ?? '无'}${ACCESS_PIN ? '，写操作需要 PIN' : ''}`);
});

/** 只在本地数据缺失或明显不完整时全量回补；日常靠 syncLatest 增量 */
function shouldBackfill() {
  return store.draws.length < 500;
}

async function bootSync() {
  if (shouldBackfill()) {
    console.log('[sync] 首次回补历史数据…');
    const result = await syncAll();
    console.log('[sync] 历史回补', result.ok ? `完成，新增 ${result.added} 期` : `失败：${result.error}`);
  }
  const latest = await syncLatest({ pageSize: 30 });
  if (latest.ok) console.log(`[sync] 最新一期 ${latest.latest}${latest.added ? `（新增 ${latest.added} 期）` : ''}`);
  else console.warn('[sync] 同步失败：', latest.error);
}

bootSync().catch((err) => console.warn('[sync] 启动同步异常：', err.message));

if (SYNC_INTERVAL_MIN > 0) {
  const timer = setInterval(() => {
    syncLatest({ pageSize: 30 })
      .then((r) => {
        if (r.added) console.log(`[sync] 新增 ${r.added} 期，最新 ${r.latest}`);
      })
      .catch((err) => console.warn('[sync] 定时同步失败：', err.message));
  }, SYNC_INTERVAL_MIN * 60 * 1000);
  timer.unref?.();
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log(`\n收到 ${signal}，正在关闭…`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}

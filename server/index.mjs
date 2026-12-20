// SuperLotto 选号台（大乐透 · 双色球）—— 零依赖 HTTP 服务：账号体系 + 静态前端 + JSON API + 定时同步。
import http from 'node:http';
import path from 'node:path';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

import { initStore, store, drawsOf, latestDraw, recentDraws, getDraw, saveTickets, saveUsers, saveSessions, savePredictions, saveSettings, saveDraws, replaceDraws, DATA_DIR } from './store.mjs';
import { syncLatest, syncAll } from './sync.mjs';
import { cstNow, ymd, syncPlan, nextDrawInfo as nextDrawInfoAt, WEEKDAYS } from './schedule.mjs';
import { computeStats, statsContext, profile } from './stats.mjs';
import { generate, STRATEGIES, combinationCount, ticketCost, singleTicketOdds, DEFAULT_FILTERS } from './generate.mjs';
import { predictIssue, baselineTickets, MODEL, MODEL_LABEL } from './predict.mjs';
import { evaluate, rulesForIssue, rulesSummary, currentRuleset, isHighPool, levelProbabilities, TOTAL_COMBOS } from './rules.mjs';
import {
  evaluate as evaluateSsq,
  rulesForIssue as ssqRulesForIssue,
  rulesSummary as ssqRulesSummary,
  currentRuleset as ssqCurrentRuleset,
  isSpecialDraw,
  levelProbabilities as ssqLevelProbabilities,
} from './ssq-rules.mjs';
import { GAMES, gameList, normalizeGame, gameConfig, publicGame, unitPriceOf } from './games.mjs';
import { syncSsqLatest, syncSsqAll } from './ssq-sync.mjs';
import {
  createUser,
  findByUsername,
  findById,
  publicUser,
  validateCredentials,
  verifyPassword,
  setPassword,
  deleteUser,
  createSession,
  readSession,
  destroySession,
  pruneSessions,
  checkLoginAllowed,
  recordLoginFailure,
  recordLoginSuccess,
  isAdmin,
  meetsRequirements,
} from './auth.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || '0.0.0.0';
const SYNC_INTERVAL_MIN = Number(process.env.SYNC_INTERVAL_MIN ?? 15);
const SYNC_SLOW_MS = (SYNC_INTERVAL_MIN > 0 ? SYNC_INTERVAL_MIN : 30) * 60 * 1000;
const SYNC_FAST_SEC = Math.max(20, Number(process.env.SYNC_FAST_SEC ?? 60));
const SYNC_WAIT_MIN = Math.max(10, Number(process.env.SYNC_WAIT_MIN ?? 50));
const SYNC_ENABLED = SYNC_INTERVAL_MIN !== 0;
const APP_VERSION = JSON.parse(await readFile(path.join(__dirname, '..', 'package.json'), 'utf8')).version;

const COOKIE = 'sl_sid';
const TRUST_PROXY = /^(1|true|yes)$/i.test(String(process.env.TRUST_PROXY ?? 'false'));

/* ------------------------------ 基础工具 ------------------------------ */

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

function sendError(res, status, message, extra = {}) {
  sendJson(res, status, { ok: false, error: message, ...extra });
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

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const out = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function isSecureRequest(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  return proto === 'https' || Boolean(req.socket.encrypted);
}

function setSessionCookie(req, res, token, maxAgeSeconds) {
  const parts = [
    `${COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  res.setHeader('set-cookie', parts.join('; '));
}

function clearSessionCookie(req, res) {
  const parts = [`${COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (isSecureRequest(req)) parts.push('Secure');
  res.setHeader('set-cookie', parts.join('; '));
}

function authOf(req) {
  if (req.__auth !== undefined) return req.__auth;
  const token = parseCookies(req)[COOKIE];
  const hit = readSession(token);
  req.__auth = hit ? { ...hit, token } : null;
  return req.__auth;
}

function clientIp(req) {
  if (TRUST_PROXY) {
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (fwd) return fwd;
  }
  return req.socket.remoteAddress || 'unknown';
}

/** 写操作必须先登录；同时拒绝非 JSON 的表单式请求，降低 CSRF 面 */
function requireAuth(req, res) {
  if (req.__auth) return req.__auth;
  const auth = authOf(req);
  if (!auth) {
    sendError(res, 401, '请先登录', { needLogin: true });
    return null;
  }
  return auth;
}

function requireAdmin(req, res) {
  const auth = requireAuth(req, res);
  if (!auth) return null;
  if (!isAdmin(auth.user)) {
    sendError(res, 403, '需要管理员权限');
    return null;
  }
  return auth;
}

/** 带 +08:00 偏移的 ISO 时间：既符合标准又能一眼看出是北京时间 */
function localIso(input = new Date()) {
  const d = new Date(new Date(input).getTime() + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}+08:00`;
}

function nextDrawInfo(game = 'dlt') {
  return nextDrawInfoAt({ now: cstNow(), latest: latestDraw(game), game });
}

/* ------------------------------ 视图组装 ------------------------------ */

function rulesetFor(game, issue) {
  return game === 'ssq' ? ssqRulesForIssue(issue) : rulesForIssue(issue);
}

function currentRulesetFor(game) {
  return game === 'ssq' ? ssqCurrentRuleset() : currentRuleset();
}

function rulesSummaryFor(game, issue = null) {
  return game === 'ssq' ? ssqRulesSummary(issue) : rulesSummary(issue);
}

function evaluateGame(game, ticket, draw, opts = {}) {
  return game === 'ssq' ? evaluateSsq(ticket, draw, opts) : evaluate(ticket, draw, opts);
}

function winProbabilityFor(game) {
  return game === 'ssq' ? ssqLevelProbabilities(ssqCurrentRuleset()).winProbability : levelProbabilities(currentRuleset()).winProbability;
}

function ticketGame(t) {
  return t && t.game === 'ssq' ? 'ssq' : 'dlt';
}

function predictionGame(p) {
  return p && p.game === 'ssq' ? 'ssq' : 'dlt';
}

function drawView(draw, game = 'dlt') {
  if (!draw) return null;
  const cfg = gameConfig(game);
  const ruleset = rulesetFor(game, draw.i);
  const high = game === 'ssq' ? isSpecialDraw(draw) : isHighPool(ruleset, draw.pb);
  const p = profile(draw.f, draw.b, game);
  const baseLevels = ruleset.levels.filter((l) => !l.specialOnly).length;
  return {
    game: cfg.key,
    issue: draw.i,
    date: draw.d,
    weekday: WEEKDAYS[new Date(`${draw.d}T12:00:00Z`).getUTCDay()] ?? '',
    front: draw.f,
    back: draw.b,
    poolBefore: game === 'ssq' ? null : draw.pb,
    poolAfter: game === 'ssq' ? draw.pb : draw.pa,
    sales: draw.sales ?? null,
    poolHigh: high,
    special: game === 'ssq' ? isSpecialDraw(draw) : undefined,
    ruleset: ruleset.key,
    rulesetLabel: ruleset.label,
    levelLabel: `${baseLevels} 奖级`,
    profile: p,
    prizes: (draw.pl || []).map(([name, amount, count]) => ({
      name,
      amount,
      count,
      floating: game === 'ssq' ? name === '一等奖' || name === '二等奖' : /^(一等奖|二等奖)/.test(name),
    })),
  };
}

function poolView(latest, game = 'dlt') {
  if (!latest) return null;
  if (game === 'ssq') {
    const special = isSpecialDraw(latest);
    return {
      amount: latest.pb,
      high: special,
      threshold: 1_500_000_000,
      scale: 3_000_000_000,
      note: special ? '特别规定生效中：福运奖（3 个红球）5 元' : '奖池 ≥ 15 亿元将进入特别规定（福运奖）',
      badge: special ? '特别规定中' : '常规',
      label: '上期奖池滚存',
    };
  }
  const ruleset = currentRuleset();
  const high = isHighPool(ruleset, latest.pb);
  return {
    amount: latest.pb,
    high,
    threshold: ruleset.poolThreshold,
    scale: 1_000_000_000,
    note: high ? '奖池 ≥ 8 亿，三至七等奖按上浮档计付' : '奖池 < 8 亿，三至七等奖按常规档计付',
    badge: high ? '≥ 8 亿' : '< 8 亿',
    label: '本期奖池（开奖前）',
  };
}

function nextPoolHint(latest, game = 'dlt') {
  if (!latest) return '';
  if (game === 'ssq') {
    const after = latest.pb || 0;
    if (isSpecialDraw(latest)) {
      return `上期奖池滚存 ${(after / 1e8).toFixed(2)} 亿元 · 特别规定执行中（奖池低于 3 亿元时停止）`;
    }
    const gap = 1_500_000_000 - after;
    return `上期奖池滚存 ${(after / 1e8).toFixed(2)} 亿元${gap > 0 ? ` · 距 15 亿特别规定还差 ${(gap / 1e8).toFixed(2)} 亿元` : ''}`;
  }
  const after = latest.pa || 0;
  const gap = 800_000_000 - after;
  return `上期开奖后奖池 ${(after / 1e8).toFixed(2)} 亿元${gap > 0 ? ` · 距 8 亿档还差 ${(gap / 1e8).toFixed(2)} 亿元` : ' · 已达 8 亿档'}`;
}

function registrationPolicy() {
  const req = meetsRequirements();
  return {
    registrationOpen: req.registrationOpen,
    needsCode: Boolean(req.registrationCode),
    sessionTtlDays: req.sessionTtlDays,
    hasUsers: store.users.length > 0,
  };
}

function overview(req, game = 'dlt') {
  const cfg = gameConfig(game);
  const latest = latestDraw(game);
  const ruleset = currentRulesetFor(game);
  const auth = authOf(req);
  const meta = game === 'ssq' ? store.meta.ssq : store.meta;
  const list = drawsOf(game);
  const odds = singleTicketOdds(game);
  return {
    ok: true,
    version: APP_VERSION,
    today: ymd(cstNow()),
    game: publicGame(cfg),
    games: gameList(),
    latest: drawView(latest, game),
    recent: recentDraws(10, game).map((d) => drawView(d, game)),
    nextDraw: nextDrawInfo(game),
    pool: poolView(latest, game),
    poolHint: nextPoolHint(latest, game),
    rules: { key: ruleset.key, label: ruleset.label, effective: ruleset.effective },
    stats: {
      draws: list.length,
      users: store.users.length,
      lastSyncAt: meta.lastSyncAt,
      lastSyncAtLocal: meta.lastSyncAt ? localIso(meta.lastSyncAt) : null,
      lastSyncStatus: meta.lastSyncStatus,
      lastSyncError: meta.lastSyncError,
    },
    serverTime: localIso(),
    sync: {
      enabled: SYNC_ENABLED,
      mode: syncState.mode,
      reason: syncState.reason,
      drawMoment: syncState.drawMoment,
      nextAt: syncState.nextAt,
      lastAttemptAt: syncState.at,
      failures: syncState.failures,
      fastIntervalSec: SYNC_FAST_SEC,
      slowIntervalMin: Math.round(SYNC_SLOW_MS / 60000),
    },
    user: publicUser(auth?.user || null),
    auth: registrationPolicy(),
    odds,
    totalCombos: odds.total,
  };
}

/* ------------------------------ 预测 ------------------------------ */

const PREDICTION_COST = 2; // 每期一注，2 元（两彩种基本投注均为 2 元）

function predictionView(p, game = predictionGame(p)) {
  const draw = getDraw(p.issue, game);
  const result = draw
    ? evaluateGame(game, { front: p.front, back: p.back }, draw, { multiple: 1 })
    : null;
  return {
    ...p,
    game,
    drawn: Boolean(draw),
    draw: draw ? { issue: draw.i, date: draw.d, front: draw.f, back: draw.b } : null,
    result,
  };
}

let predictionLock = Promise.resolve();

/** 为「下一期」生成预测；同一彩种同一期只生成一次，并发调用串行化，之后永不改写 */
function ensurePrediction(game = 'dlt') {
  const job = predictionLock.then(() => ensurePredictionOnce(game), () => ensurePredictionOnce(game));
  predictionLock = job.catch(() => {});
  return job;
}

async function ensurePredictionOnce(game = 'dlt') {
  const next = nextDrawInfo(game);
  if (!next) return null;
  if (getDraw(next.issue, game)) return null; // 已经开奖的期不补预测，避免用事后数据
  const existing = store.predictions.find((p) => predictionGame(p) === game && p.issue === next.issue);
  if (existing) return existing;
  const ctx = statsContext(drawsOf(game), 100, game);
  if (!ctx.last) return null;
  const pred = predictIssue({ issue: next.issue, ctx, game });
  const record = { ...pred, game, createdAt: new Date().toISOString() };
  store.predictions.push(record);
  await savePredictions();
  const cfg = gameConfig(game);
  console.log(
    `[predict] ${cfg.name} 第 ${next.issue} 期预测已冻结：${pred.front.map((n) => String(n).padStart(2, '0')).join(' ')} + ${pred.back
      .map((n) => String(n).padStart(2, '0'))
      .join(' ')}`
  );
  return record;
}

function predictionsPayload(game = 'dlt') {
  const cfg = gameConfig(game);
  const items = store.predictions
    .filter((p) => predictionGame(p) === game)
    .slice()
    .sort((a, b) => Number(b.issue) - Number(a.issue))
    .map((p) => predictionView(p, game));

  const drawn = items.filter((p) => p.drawn);
  const wins = drawn.filter((p) => p.result?.won);
  const spent = drawn.length * PREDICTION_COST;
  const won = wins.reduce((s, p) => s + (p.result?.amount || 0), 0);

  // 随机基线：同期用纯随机生成 20 注/期，看模型是否只是噪声
  const perIssue = 20;
  let baselineWins = 0;
  let baselineWon = 0;
  const baselineByLevel = {};
  for (const p of drawn) {
    const draw = getDraw(p.issue, game);
    if (!draw) continue;
    for (const t of baselineTickets({ issue: p.issue, count: perIssue, game })) {
      const r = evaluateGame(game, t, draw, {});
      if (r.won) {
        baselineWins += 1;
        baselineWon += r.amount;
        baselineByLevel[r.name] = (baselineByLevel[r.name] || 0) + 1;
      }
    }
  }
  const baselineTicketsTotal = drawn.length * perIssue;
  const theoretical = winProbabilityFor(game);

  const byLevel = {};
  for (const p of wins) byLevel[p.result.name] = (byLevel[p.result.name] || 0) + 1;

  const next = nextDrawInfo(game);
  const current = next ? store.predictions.find((p) => predictionGame(p) === game && p.issue === next.issue) || null : null;

  return {
    ok: true,
    game: cfg.key,
    model: MODEL,
    modelLabel: MODEL_LABEL,
    current: current ? predictionView(current, game) : null,
    nextDraw: next,
    items,
    odds: singleTicketOdds(game),
    summary: {
      total: items.length,
      drawn: drawn.length,
      wins: wins.length,
      spent,
      won,
      net: won - spent,
      winRate: drawn.length ? wins.length / drawn.length : 0,
      theoretical,
      byLevel,
    },
    baseline: {
      perIssue,
      tickets: baselineTicketsTotal,
      wins: baselineWins,
      won: baselineWon,
      winRate: baselineTicketsTotal ? baselineWins / baselineTicketsTotal : 0,
      byLevel: baselineByLevel,
      expectedWins: baselineTicketsTotal * theoretical,
      net: baselineWon - baselineTicketsTotal * PREDICTION_COST,
    },
    disclaimer:
      '每期开奖相互独立，模型无法改变中奖概率。这里是「先冻结预测、开奖后核对」的记录实验，随机基线用来判断结果是否只是噪声。',
  };
}

/* ------------------------------ 我的号码 ------------------------------ */

function ticketCostOf(t) {
  const cfg = gameConfig(ticketGame(t));
  return unitPriceOf(cfg, Boolean(t.append)) * (t.multiple || 1);
}

function evaluateTicket(t) {
  const game = ticketGame(t);
  const draw = t.issue ? getDraw(t.issue, game) : null;
  const result = draw
    ? evaluateGame(game, { front: t.front, back: t.back }, draw, {
        append: Boolean(t.append) && gameConfig(game).append,
        multiple: t.multiple,
      })
    : null;
  return { ...t, game, cost: ticketCostOf(t), result, pending: !draw };
}

function userTicketList(userId, issueFilter, statusFilter = 'all', game = 'dlt') {
  let list = store.tickets.filter((t) => t.userId === userId && ticketGame(t) === game);
  if (issueFilter && issueFilter !== 'all') list = list.filter((t) => t.issue === issueFilter);
  const items = list.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).map(evaluateTicket);
  if (statusFilter === 'pending') return items.filter((t) => t.pending);
  if (statusFilter === 'won') return items.filter((t) => t.result?.won);
  if (statusFilter === 'lost') return items.filter((t) => !t.pending && t.result && !t.result.won);
  return items;
}

/* ------------------------------ 备份 / 恢复 ------------------------------ */

function validNumberSet(arr, count, max) {
  return (
    Array.isArray(arr) &&
    arr.length === count &&
    new Set(arr).size === count &&
    arr.every((n) => Number.isInteger(n) && n >= 1 && n <= max)
  );
}

function validateBackup(bundle) {
  const errors = [];
  const push = (msg) => {
    if (errors.length < 12) errors.push(msg);
  };
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) return ['备份文件不是合法的 JSON 对象'];
  if (bundle.format !== 'superlotto-backup') push('不是 SuperLotto 备份文件（format 不匹配）');
  if (bundle.formatVersion !== 1) push(`不支持的备份格式版本：${bundle.formatVersion}`);
  const data = bundle.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return [...errors, '备份缺少 data 字段'].filter(Boolean);

  if (!Array.isArray(data.draws)) push('data.draws 必须是数组');
  else {
    for (let idx = 0; idx < data.draws.length; idx += 1) {
      const d = data.draws[idx];
      if (
        !d ||
        typeof d !== 'object' ||
        typeof d.i !== 'string' ||
        typeof d.d !== 'string' ||
        !validNumberSet(d.f, 5, 35) ||
        !validNumberSet(d.b, 2, 12)
      ) {
        push(`开奖记录第 ${idx + 1} 条格式不正确`);
        if (errors.length >= 12) break;
      }
    }
  }

  if (data.ssqDraws != null) {
    if (!Array.isArray(data.ssqDraws)) push('data.ssqDraws 必须是数组');
    else {
      for (let idx = 0; idx < data.ssqDraws.length; idx += 1) {
        const d = data.ssqDraws[idx];
        if (
          !d ||
          typeof d !== 'object' ||
          typeof d.i !== 'string' ||
          typeof d.d !== 'string' ||
          !validNumberSet(d.f, 6, 33) ||
          !validNumberSet(d.b, 1, 16)
        ) {
          push(`双色球开奖记录第 ${idx + 1} 条格式不正确`);
          if (errors.length >= 12) break;
        }
      }
    }
  }

  if (!Array.isArray(data.users)) push('data.users 必须是数组');
  else {
    const ids = new Set();
    const names = new Set();
    for (let idx = 0; idx < data.users.length; idx += 1) {
      const u = data.users[idx];
      if (
        !u ||
        typeof u !== 'object' ||
        typeof u.id !== 'string' ||
        !u.id ||
        typeof u.username !== 'string' ||
        !u.username.trim() ||
        typeof u.salt !== 'string' ||
        typeof u.hash !== 'string' ||
        !['admin', 'user'].includes(u.role)
      ) {
        push(`账号第 ${idx + 1} 条格式不正确`);
        if (errors.length >= 12) break;
      } else {
        if (ids.has(u.id)) push(`账号 id 重复：${u.id}`);
        if (names.has(u.username.toLowerCase())) push(`用户名重复：${u.username}`);
        ids.add(u.id);
        names.add(u.username.toLowerCase());
      }
    }
    if (data.users.length && !data.users.some((u) => u?.role === 'admin')) push('备份中至少需要一个管理员账号');
  }

  const userIds = new Set(data.users?.map?.((u) => u?.id).filter(Boolean) || []);
  if (!Array.isArray(data.tickets)) push('data.tickets 必须是数组');
  else {
    for (let idx = 0; idx < data.tickets.length; idx += 1) {
      const t = data.tickets[idx];
      const tg = t?.game == null ? 'dlt' : t.game;
      const tcfg = GAMES[tg];
      if (
        !t ||
        typeof t !== 'object' ||
        typeof t.id !== 'string' ||
        !t.id ||
        !tcfg ||
        !validNumberSet(t.front, tcfg.front.pick, tcfg.front.max) ||
        !validNumberSet(t.back, tcfg.back.pick, tcfg.back.max)
      ) {
        push(`号码第 ${idx + 1} 条格式不正确`);
        if (errors.length >= 12) break;
      } else if (t.userId != null && !userIds.has(t.userId)) {
        push(`号码第 ${idx + 1} 条引用了不存在的账号`);
        if (errors.length >= 12) break;
      } else if (t.multiple != null && (!Number.isInteger(t.multiple) || t.multiple < 1 || t.multiple > 99)) {
        push(`号码第 ${idx + 1} 条倍数不合法`);
        if (errors.length >= 12) break;
      }
    }
  }

  if (data.predictions != null) {
    if (!Array.isArray(data.predictions)) push('data.predictions 必须是数组');
    else {
      for (let idx = 0; idx < data.predictions.length; idx += 1) {
        const p = data.predictions[idx];
        const pg = p?.game == null ? 'dlt' : p.game;
        const pcfg = GAMES[pg];
        if (
          !p ||
          typeof p !== 'object' ||
          typeof p.issue !== 'string' ||
          !pcfg ||
          !validNumberSet(p.front, pcfg.front.pick, pcfg.front.max) ||
          !validNumberSet(p.back, pcfg.back.pick, pcfg.back.max)
        ) {
          push(`预测记录第 ${idx + 1} 条格式不正确`);
          if (errors.length >= 12) break;
        }
      }
    }
  }
  if (data.settings != null && (typeof data.settings !== 'object' || Array.isArray(data.settings))) {
    push('data.settings 必须是对象');
  }
  return errors;
}

function summarize(items) {
  const spent = items.reduce((s, t) => s + t.cost, 0);
  const won = items.reduce((s, t) => s + (t.result?.amount || 0), 0);
  const pending = items.filter((t) => t.pending).length;
  const wins = items.filter((t) => t.result?.won);
  return {
    count: items.length,
    spent,
    won,
    net: won - spent,
    pending,
    winCount: wins.length,
    winRate: items.length ? wins.length / items.length : 0,
    bestLevel: wins.length ? Math.min(...wins.map((t) => t.result.level)) : null,
  };
}

function issueOptions(userId, game = 'dlt') {
  return [...new Set(store.tickets.filter((t) => t.userId === userId && ticketGame(t) === game).map((t) => t.issue).filter(Boolean))]
    .sort((a, b) => Number(b) - Number(a))
    .map((issue) => ({ issue, drawn: Boolean(getDraw(issue, game)) }));
}

function meSummary(userId, game = 'dlt') {
  const all = userTicketList(userId, 'all', 'all', game);
  const byIssue = new Map();
  for (const t of all) {
    if (!t.issue) continue;
    if (!byIssue.has(t.issue)) byIssue.set(t.issue, []);
    byIssue.get(t.issue).push(t);
  }
  const issues = [...byIssue.entries()]
    .sort((a, b) => Number(b[0]) - Number(a[0]))
    .map(([issue, items]) => ({
      issue,
      drawn: Boolean(getDraw(issue, game)),
      ...summarize(items),
    }));

  const wins = all
    .filter((t) => t.result?.won)
    .sort((a, b) => Number(b.issue) - Number(a.issue))
    .slice(0, 20)
    .map((t) => ({
      id: t.id,
      game,
      issue: t.issue,
      front: t.front,
      back: t.back,
      append: t.append,
      multiple: t.multiple,
      level: t.result.level,
      name: t.result.name,
      amount: t.result.amount,
      matched: t.result.matched,
    }));

  return { summary: summarize(all), issues, wins, issuesCount: issues.length };
}

function csvEscape(value) {
  const s = String(value ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/* ------------------------------ 路由 ------------------------------ */

const PUBLIC_PATHS = new Set([
  '/api/health',
  '/api/auth/me',
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/logout',
]);

async function apiRoute(req, res, url) {
  const { pathname, searchParams } = url;
  const method = req.method || 'GET';

  // 所有写操作必须是 JSON（包括登录/注册/退出），降低表单式 CSRF 面
  if (method !== 'GET' && method !== 'HEAD') {
    const type = String(req.headers['content-type'] || '').toLowerCase();
    if (!type.includes('application/json')) {
      return sendError(res, 415, '写操作需要 application/json');
    }
  }

  // 默认全站需要登录：只有健康检查与登录/注册入口开放
  if (!PUBLIC_PATHS.has(pathname)) {
    const auth = authOf(req);
    if (!auth) return sendError(res, 401, '请先登录', { needLogin: true });
    req.__auth = auth;
  }

  /* ---------- 账号 ---------- */

  if (pathname === '/api/auth/me' && method === 'GET') {
    const auth = authOf(req);
    return sendJson(res, 200, { ok: true, user: publicUser(auth?.user || null), auth: registrationPolicy() });
  }

  if (pathname === '/api/auth/register' && method === 'POST') {
    const policy = registrationPolicy();
    if (!policy.registrationOpen) return sendError(res, 403, '本实例已关闭注册，请联系管理员建号');
    const body = await readBody(req);
    if (policy.needsCode) {
      const expected = meetsRequirements().registrationCode;
      if (String(body.code || '') !== expected) return sendError(res, 403, '邀请码不正确');
    }
    if (findByUsername(body.username)) return sendError(res, 409, '用户名已被占用');
    const invalid = validateCredentials(body.username, body.password);
    if (invalid) return sendError(res, 400, invalid);

    const role = store.users.length === 0 ? 'admin' : 'user';
    const user = await createUser({ username: String(body.username).trim(), password: body.password, role });
    const { token, expiresAt } = await createSession(user.id, { ua: req.headers['user-agent'], ip: clientIp(req) });
    user.lastLoginAt = new Date().toISOString();
    await saveUsers();
    setSessionCookie(req, res, token, Math.round((expiresAt - Date.now()) / 1000));
    return sendJson(res, 200, { ok: true, user: publicUser(user), firstUser: role === 'admin' });
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const body = await readBody(req);
    const key = `${clientIp(req)}|${String(body.username || '').toLowerCase()}`;
    const gate = checkLoginAllowed(key);
    if (!gate.allowed) {
      return sendError(res, 429, `尝试次数过多，请 ${Math.ceil(gate.retryAfterMs / 60000)} 分钟后再试`);
    }
    const user = findByUsername(body.username);
    if (!user || !verifyPassword(body.password, user.salt, user.hash)) {
      recordLoginFailure(key);
      return sendError(res, 401, '用户名或密码不正确');
    }
    recordLoginSuccess(key);
    user.lastLoginAt = new Date().toISOString();
    await saveUsers();
    const { token, expiresAt } = await createSession(user.id, { ua: req.headers['user-agent'], ip: clientIp(req) });
    setSessionCookie(req, res, token, Math.round((expiresAt - Date.now()) / 1000));
    return sendJson(res, 200, { ok: true, user: publicUser(user) });
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    const auth = authOf(req);
    if (auth) await destroySession(auth.token);
    clearSessionCookie(req, res);
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/auth/password' && method === 'POST') {
    const auth = requireAuth(req, res);
    if (!auth) return;
    const body = await readBody(req);
    if (!verifyPassword(body.currentPassword, auth.user.salt, auth.user.hash)) {
      return sendError(res, 403, '当前密码不正确');
    }
    const invalid = validateCredentials(auth.user.username, body.newPassword);
    if (invalid) return sendError(res, 400, invalid);
    await setPassword(auth.user, body.newPassword);
    // 改密后重新签发当前会话
    const { token, expiresAt } = await createSession(auth.user.id, { ua: req.headers['user-agent'], ip: clientIp(req) });
    setSessionCookie(req, res, token, Math.round((expiresAt - Date.now()) / 1000));
    return sendJson(res, 200, { ok: true });
  }

  /* ---------- 管理员 ---------- */

  if (pathname === '/api/admin/users' && method === 'GET') {
    const auth = requireAdmin(req, res);
    if (!auth) return;
    const rows = store.users.map((u) => ({
      ...publicUser(u),
      tickets: store.tickets.filter((t) => t.userId === u.id).length,
      isMe: u.id === auth.user.id,
    }));
    return sendJson(res, 200, { ok: true, users: rows });
  }

  if (pathname === '/api/admin/users' && method === 'POST') {
    const auth = requireAdmin(req, res);
    if (!auth) return;
    const body = await readBody(req);
    const username = String(body.username || '').trim();
    if (findByUsername(username)) return sendError(res, 409, '用户名已被占用');
    const password = String(body.password || '').trim() || crypto.randomBytes(6).toString('base64url').slice(0, 10);
    const invalid = validateCredentials(username, password);
    if (invalid) return sendError(res, 400, invalid);
    const role = body.role === 'admin' ? 'admin' : 'user';
    const user = await createUser({ username, password, role });
    return sendJson(res, 200, { ok: true, user: publicUser(user), password });
  }

  if (pathname.startsWith('/api/admin/users/') && method === 'POST') {
    const auth = requireAdmin(req, res);
    if (!auth) return;
    const [, , , , id, action] = pathname.split('/');
    const target = findById(id);
    if (!target) return sendError(res, 404, '用户不存在');

    if (action === 'reset') {
      const body = await readBody(req);
      const password = String(body.password || '').trim() || crypto.randomBytes(6).toString('base64url').slice(0, 10);
      const invalid = validateCredentials(target.username, password);
      if (invalid) return sendError(res, 400, invalid);
      await setPassword(target, password);
      return sendJson(res, 200, { ok: true, password });
    }
    if (action === 'role') {
      const body = await readBody(req);
      const role = body.role === 'admin' ? 'admin' : 'user';
      if (target.id === auth.user.id && role !== 'admin') return sendError(res, 400, '不能取消自己的管理员身份');
      target.role = role;
      await saveUsers();
      return sendJson(res, 200, { ok: true, user: publicUser(target) });
    }
    return sendError(res, 404, '接口不存在');
  }

  if (pathname.startsWith('/api/admin/users/') && method === 'DELETE') {
    const auth = requireAdmin(req, res);
    if (!auth) return;
    const id = pathname.split('/')[4];
    if (id === auth.user.id) return sendError(res, 400, '不能删除自己');
    const target = findById(id);
    if (!target) return sendError(res, 404, '用户不存在');
    const admins = store.users.filter((u) => u.role === 'admin');
    if (target.role === 'admin' && admins.length <= 1) return sendError(res, 400, '至少保留一个管理员');
    await deleteUser(id);
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/admin/backup' && method === 'GET') {
    const auth = requireAdmin(req, res);
    if (!auth) return;
    const backup = {
      format: 'superlotto-backup',
      formatVersion: 1,
      appVersion: APP_VERSION,
      exportedAt: new Date().toISOString(),
      data: {
        draws: store.draws,
        ssqDraws: store.ssqDraws,
        tickets: store.tickets,
        users: store.users,
        predictions: store.predictions,
        settings: store.settings,
      },
    };
    const body = Buffer.from(JSON.stringify(backup), 'utf8');
    const fileName = `superlotto-backup-${ymd(cstNow())}.json`;
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="${fileName}"`,
      'content-length': body.length,
      'cache-control': 'no-store',
    });
    return res.end(body);
  }

  if (pathname === '/api/admin/restore' && method === 'POST') {
    const auth = requireAdmin(req, res);
    if (!auth) return;
    const bundle = await readBody(req, 20 * 1024 * 1024);
    const errors = validateBackup(bundle);
    if (errors.length) return sendError(res, 400, errors.join('；'), { problems: errors });
    const data = bundle.data;
    replaceDraws(data.draws, 'dlt');
    const hasSsqDraws = Array.isArray(data.ssqDraws);
    if (hasSsqDraws) replaceDraws(data.ssqDraws, 'ssq');
    store.users = data.users;
    store.tickets = data.tickets;
    store.predictions = data.predictions || [];
    store.settings = data.settings || {};
    const userIds = new Set(store.users.map((u) => u.id));
    store.sessions = store.sessions.filter((s) => userIds.has(s.userId));
    if (bundle.exportedAt && Number.isFinite(Date.parse(bundle.exportedAt))) {
      store.meta.lastSyncAt = new Date(bundle.exportedAt).toISOString();
      store.meta.lastSyncStatus = 'restored';
      if (hasSsqDraws) {
        store.meta.ssq.lastSyncAt = new Date(bundle.exportedAt).toISOString();
        store.meta.ssq.lastSyncStatus = 'restored';
      }
    }
    await Promise.all([
      saveDraws('dlt'),
      hasSsqDraws ? saveDraws('ssq') : Promise.resolve(),
      saveTickets(),
      saveUsers(),
      savePredictions(),
      saveSettings(),
      saveSessions(),
    ]);
    return sendJson(res, 200, {
      ok: true,
      restored: {
        draws: store.draws.length,
        ssqDraws: store.ssqDraws.length,
        tickets: store.tickets.length,
        users: store.users.length,
        predictions: store.predictions.length,
      },
    });
  }

  /* ---------- 公共只读 ---------- */

  if (pathname === '/api/health') {
    return sendJson(res, 200, {
      ok: true,
      version: APP_VERSION,
      draws: store.draws.length,
      ssqDraws: store.ssqDraws.length,
      users: store.users.length,
      latest: latestDraw('dlt')?.i ?? null,
      ssqLatest: latestDraw('ssq')?.i ?? null,
      lastSyncAt: store.meta.lastSyncAt,
      lastSyncAtLocal: store.meta.lastSyncAt ? localIso(store.meta.lastSyncAt) : null,
      ssqLastSyncAt: store.meta.ssq.lastSyncAt,
      ssqLastSyncAtLocal: store.meta.ssq.lastSyncAt ? localIso(store.meta.ssq.lastSyncAt) : null,
      serverTime: localIso(),
      timezone: 'Asia/Shanghai (UTC+8)',
      dataDir: DATA_DIR,
    });
  }

  if (pathname === '/api/overview' && method === 'GET') {
    return sendJson(res, 200, overview(req, normalizeGame(searchParams.get('game'))));
  }

  if (pathname === '/api/draws' && method === 'GET') {
    const game = normalizeGame(searchParams.get('game'));
    const all = drawsOf(game);
    const limit = Math.min(500, Math.max(1, Number(searchParams.get('limit')) || 30));
    const before = searchParams.get('before');
    let list = all;
    if (before) list = list.filter((d) => Number(d.i) < Number(before));
    return sendJson(res, 200, {
      ok: true,
      game,
      total: all.length,
      items: list.slice(-limit).reverse().map((d) => drawView(d, game)),
    });
  }

  if (pathname.startsWith('/api/draws/') && method === 'GET') {
    const issue = pathname.split('/')[3];
    const game = normalizeGame(searchParams.get('game'));
    const draw = getDraw(issue, game);
    if (!draw) return sendError(res, 404, `没有第 ${issue} 期的开奖记录`);
    return sendJson(res, 200, { ok: true, game, draw: drawView(draw, game) });
  }

  if (pathname === '/api/stats' && method === 'GET') {
    const game = normalizeGame(searchParams.get('game'));
    const all = drawsOf(game);
    const windowParam = searchParams.get('window');
    const windowSize = windowParam === 'all' ? 0 : Math.max(10, Math.min(all.length, Number(windowParam) || 100));
    return sendJson(res, 200, { ok: true, game, stats: computeStats(all, windowSize, game) });
  }

  if (pathname === '/api/rules' && method === 'GET') {
    const game = normalizeGame(searchParams.get('game'));
    const cfg = gameConfig(game);
    const issue = searchParams.get('issue');
    return sendJson(res, 200, {
      ok: true,
      game: cfg.key,
      rules: rulesSummaryFor(game, issue || null),
      play: {
        frontRange: [1, cfg.front.max],
        backRange: [1, cfg.back.max],
        frontPick: cfg.front.pick,
        backPick: cfg.back.pick,
        basePrice: cfg.unitPrice,
        appendPrice: cfg.appendPrice,
        drawDays: cfg.drawText,
        claimWindowDays: cfg.claimWindowDays,
        maxPerTicket: cfg.maxPerTicket,
        maxPerTicketWithAppend: cfg.maxPerTicketWithAppend,
        multipleRange: [...cfg.multipleRange],
        frontName: cfg.front.name,
        backName: cfg.back.name,
        append: cfg.append,
        special: game === 'ssq',
      },
    });
  }

  if (pathname === '/api/strategies' && method === 'GET') {
    const game = normalizeGame(searchParams.get('game'));
    return sendJson(res, 200, { ok: true, game, strategies: STRATEGIES, filters: DEFAULT_FILTERS, config: publicGame(game) });
  }

  if (pathname === '/api/generate' && method === 'POST') {
    const body = await readBody(req);
    const game = normalizeGame(body.game || searchParams.get('game'));
    const all = drawsOf(game);
    const windowSize = body.window === 'all' ? 0 : Math.max(10, Math.min(all.length, Number(body.window) || 100));
    const ctx = statsContext(all, windowSize, game);
    if (!ctx.last) return sendError(res, 409, '还没有开奖数据，请先同步');
    const result = generate({
      ctx,
      game,
      strategy: body.strategy || 'random',
      count: body.count || 1,
      filters: body.filters || {},
      append: !!body.append,
      multiple: body.multiple || 1,
    });
    if (result.problems?.length) return sendError(res, 400, result.problems.join('；'));
    return sendJson(res, 200, { ok: true, ...result, strategies: STRATEGIES, filters: DEFAULT_FILTERS });
  }

  if (pathname === '/api/evaluate' && method === 'POST') {
    const body = await readBody(req);
    const game = normalizeGame(body.game || searchParams.get('game'));
    const cfg = gameConfig(game);
    const issue = String(body.issue || latestDraw(game)?.i || '');
    const draw = getDraw(issue, game);
    if (!draw) return sendError(res, 404, `没有第 ${issue} 期的开奖记录`);
    const items = (body.items || []).map((it) => ({
      ...it,
      result: evaluateGame(game, { front: it.front.map(Number), back: it.back.map(Number) }, draw, {
        append: Boolean(it.append) && cfg.append,
        multiple: it.multiple || 1,
      }),
    }));
    return sendJson(res, 200, { ok: true, game, issue, draw: drawView(draw, game), items });
  }

  if (pathname === '/api/tools/combos' && method === 'POST') {
    const body = await readBody(req);
    const game = normalizeGame(body.game || searchParams.get('game'));
    const combo = combinationCount({
      frontDan: (body.frontDan || []).map(Number),
      frontTuo: (body.frontTuo || []).map(Number),
      backDan: (body.backDan || []).map(Number),
      backTuo: (body.backTuo || []).map(Number),
      game,
    });
    const cost = combo.valid
      ? ticketCost({ count: combo.count, append: !!body.append, multiple: body.multiple || 1, game })
      : null;
    return sendJson(res, 200, { ok: true, game, ...combo, cost });
  }

  /* ---------- 预测 ---------- */

  if (pathname === '/api/predictions' && method === 'GET') {
    const game = normalizeGame(searchParams.get('game'));
    await ensurePrediction(game);
    return sendJson(res, 200, predictionsPayload(game));
  }

  if (pathname === '/api/predictions/run' && method === 'POST') {
    const body = await readBody(req).catch(() => ({}));
    const game = normalizeGame(body.game || searchParams.get('game'));
    const created = await ensurePrediction(game);
    return sendJson(res, 200, { ok: true, created: Boolean(created), ...predictionsPayload(game) });
  }

  /* ---------- 我的号码（需登录） ---------- */

  if (pathname === '/api/tickets' && method === 'GET') {
    const auth = requireAuth(req, res);
    if (!auth) return;
    const game = normalizeGame(searchParams.get('game'));
    const issueFilter = searchParams.get('issue') || 'all';
    const statusFilter = searchParams.get('status') || 'all';
    const items = userTicketList(auth.user.id, issueFilter, statusFilter, game);
    return sendJson(res, 200, {
      ok: true,
      game,
      issue: issueFilter,
      status: statusFilter,
      items,
      issues: issueOptions(auth.user.id, game),
      summary: summarize(items),
    });
  }

  if (pathname === '/api/tickets' && method === 'POST') {
    const auth = requireAuth(req, res);
    if (!auth) return;
    const body = await readBody(req);
    const game = normalizeGame(body.game || searchParams.get('game'));
    const cfg = gameConfig(game);
    const front = (body.front || []).map(Number).sort((a, b) => a - b);
    const back = (body.back || []).map(Number).sort((a, b) => a - b);
    if (front.length !== cfg.front.pick || new Set(front).size !== cfg.front.pick || front.some((n) => n < 1 || n > cfg.front.max)) {
      return sendError(res, 400, `${cfg.front.name}需要 ${cfg.front.pick} 个 01-${cfg.front.max} 之间不重复的号码`);
    }
    if (back.length !== cfg.back.pick || new Set(back).size !== cfg.back.pick || back.some((n) => n < 1 || n > cfg.back.max)) {
      return sendError(res, 400, `${cfg.back.name}需要 ${cfg.back.pick} 个 01-${cfg.back.max} 之间不重复的号码`);
    }
    const issue = body.issue ? String(body.issue) : nextDrawInfo(game)?.issue ?? null;
    const duplicate = store.tickets.find(
      (t) =>
        t.userId === auth.user.id &&
        ticketGame(t) === game &&
        t.issue === issue &&
        t.front.join() === front.join() &&
        t.back.join() === back.join()
    );
    if (duplicate) return sendError(res, 409, '这一期已经保存过这注号码了');

    const ticket = {
      id: crypto.randomUUID(),
      userId: auth.user.id,
      game,
      front,
      back,
      append: Boolean(cfg.append && body.append),
      multiple: Math.max(1, Math.min(99, Number(body.multiple) || 1)),
      issue,
      note: String(body.note || '').slice(0, 60),
      createdAt: new Date().toISOString(),
    };
    store.tickets.push(ticket);
    await saveTickets();
    return sendJson(res, 200, { ok: true, ticket });
  }

  if (pathname.startsWith('/api/tickets/') && method === 'PATCH') {
    const auth = requireAuth(req, res);
    if (!auth) return;
    const id = pathname.split('/')[3];
    const target = store.tickets.find((t) => t.id === id);
    if (!target) return sendError(res, 404, '没有这条记录');
    if (target.userId !== auth.user.id) return sendError(res, 403, '不能修改别人的号码');
    const body = await readBody(req);
    const cfg = gameConfig(ticketGame(target));
    let multiple = target.multiple || 1;
    if (body.multiple !== undefined) {
      multiple = Number(body.multiple);
      if (!Number.isInteger(multiple) || multiple < 1 || multiple > 99) {
        return sendError(res, 400, '倍数需为 1–99 的整数');
      }
    }
    if (body.append !== undefined) {
      if (!cfg.append && body.append) return sendError(res, 400, '该彩种不支持追加投注');
      target.append = Boolean(cfg.append && body.append);
    }
    if (body.note !== undefined) target.note = String(body.note || '').slice(0, 60);
    target.multiple = multiple;
    await saveTickets();
    return sendJson(res, 200, { ok: true, ticket: evaluateTicket(target) });
  }

  if (pathname.startsWith('/api/tickets/') && method === 'DELETE') {
    const auth = requireAuth(req, res);
    if (!auth) return;
    const id = pathname.split('/')[3];
    const target = store.tickets.find((t) => t.id === id);
    if (!target) return sendError(res, 404, '没有这条记录');
    if (target.userId !== auth.user.id && !isAdmin(auth.user)) return sendError(res, 403, '不能删除别人的号码');
    store.tickets = store.tickets.filter((t) => t.id !== id);
    await saveTickets();
    return sendJson(res, 200, { ok: true });
  }

  /* ---------- 个人统计 / 导出 ---------- */

  if (pathname === '/api/me/summary' && method === 'GET') {
    const auth = requireAuth(req, res);
    if (!auth) return;
    const game = normalizeGame(searchParams.get('game'));
    return sendJson(res, 200, { ok: true, game, ...meSummary(auth.user.id, game) });
  }

  if (pathname === '/api/me/export.csv' && method === 'GET') {
    const auth = requireAuth(req, res);
    if (!auth) return;
    const game = normalizeGame(searchParams.get('game'));
    const isSsq = game === 'ssq';
    const items = userTicketList(auth.user.id, 'all', 'all', game).reverse();
    const head = isSsq
      ? ['期号', '开奖日期', '红球', '蓝球', '倍数', '投入(元)', '命中', '奖级', '中奖(元)']
      : ['期号', '开奖日期', '前区', '后区', '追加', '倍数', '投入(元)', '命中', '奖级', '中奖(元)'];
    const lines = [head.join(',')];
    for (const t of items) {
      const draw = t.issue ? getDraw(t.issue, game) : null;
      const common = [
        t.issue || '',
        draw?.d || '',
        t.front.map((n) => String(n).padStart(2, '0')).join(' '),
        t.back.map((n) => String(n).padStart(2, '0')).join(' '),
      ];
      const tail = [
        t.multiple,
        t.cost,
        t.result ? `${t.result.frontHit}+${t.result.backHit}` : '待开奖',
        t.result?.name || '',
        t.result?.amount ?? '',
      ];
      const row = isSsq ? [...common, ...tail] : [...common, t.append ? '是' : '否', ...tail];
      lines.push(row.map(csvEscape).join(','));
    }
    const body = Buffer.from(`\ufeff${lines.join('\r\n')}`, 'utf8');
    // HTTP 头必须是 ASCII：中文用户名走 RFC 5987 的 filename*
    const prefix = isSsq ? 'ssq' : 'superlotto';
    const label = isSsq ? '双色球' : '大乐透';
    const asciiName = `${prefix}-${auth.user.username.replace(/[^\w.-]/g, '_')}.csv`;
    const utf8Name = encodeURIComponent(`${label}-${auth.user.username}.csv`);
    res.writeHead(200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${utf8Name}`,
      'content-length': body.length,
      'cache-control': 'no-store',
    });
    return res.end(body);
  }

  /* ---------- 同步（管理员） ---------- */

  if (pathname === '/api/sync' && method === 'POST') {
    const auth = requireAdmin(req, res);
    if (!auth) return;
    const body = await readBody(req).catch(() => ({}));
    const game = normalizeGame(body.game || searchParams.get('game'));
    const result =
      game === 'ssq'
        ? body.full
          ? await syncSsqAll()
          : await syncSsqLatest({ pageSize: 60 })
        : body.full
          ? await syncAll()
          : await syncLatest({ pageSize: 60 });
    if (result.ok) await ensurePrediction(game).catch(() => {});
    return sendJson(res, 200, {
      ok: result.ok,
      game,
      ...result,
      latest: result.latest ?? latestDraw(game)?.i ?? null,
      total: drawsOf(game).length,
    });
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
    if (!path.extname(rel)) return serveStatic(req, res, '/index.html');
    return sendError(res, 404, '文件不存在');
  }

  const ext = path.extname(filePath).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const etag = `W/"${info.size.toString(16)}-${info.mtimeMs.toString(16)}"`;
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { etag });
    return res.end();
  }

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
pruneSessions();

server.listen(PORT, HOST, () => {
  console.log(`SuperLotto 选号台（大乐透 · 双色球） v${APP_VERSION}`);
  console.log(`  监听 http://${HOST}:${PORT}`);
  console.log(
    `  数据目录 ${DATA_DIR}（大乐透 ${store.draws.length} 期${store.meta.seeded ? '，已从内置种子初始化' : ''} · 双色球 ${store.ssqDraws.length} 期${store.meta.ssq.seeded ? '，已从内置种子初始化' : ''}）`
  );
  console.log(`  大乐透最新 ${latestDraw('dlt')?.i ?? '无'} · 双色球最新 ${latestDraw('ssq')?.i ?? '无'} · 账号 ${store.users.length} 个`);
});

async function bootSync() {
  if (store.draws.length < 500) {
    console.log('[sync] 大乐透首次回补历史数据…');
    const result = await syncAll();
    console.log('[sync] 大乐透历史回补', result.ok ? `完成，新增 ${result.added} 期` : `失败：${result.error}`);
  }
  if (store.ssqDraws.length < 500) {
    console.log('[sync] 双色球首次回补历史数据…');
    const result = await syncSsqAll();
    console.log('[sync] 双色球历史回补', result.ok ? `完成，新增 ${result.added} 期` : `失败：${result.error}`);
  }
  const dltLatest = await syncLatest({ pageSize: 30 });
  if (dltLatest.ok) console.log(`[sync] 大乐透最新一期 ${dltLatest.latest}${dltLatest.added ? `（新增 ${dltLatest.added} 期）` : ''}`);
  else console.warn('[sync] 大乐透同步失败：', dltLatest.error);
  const ssqLatest = await syncSsqLatest({ pageSize: 30 });
  if (ssqLatest.ok) console.log(`[sync] 双色球最新一期 ${ssqLatest.latest}${ssqLatest.added ? `（新增 ${ssqLatest.added} 期）` : ''}`);
  else console.warn('[sync] 双色球同步失败：', ssqLatest.error);
}

async function ensurePredictions() {
  await ensurePrediction('dlt').catch((err) => console.warn('[predict] 大乐透预测异常：', err.message));
  await ensurePrediction('ssq').catch((err) => console.warn('[predict] 双色球预测异常：', err.message));
}

const startupTask = SYNC_ENABLED ? bootSync().then(ensurePredictions) : ensurePredictions();
startupTask
  .catch((err) => console.warn('[sync] 启动同步异常：', err.message))
  .finally(() => {
    if (!SYNC_ENABLED) return;
    const plan = planSync();
    syncState.mode = plan.mode;
    syncState.reason = plan.reason;
    syncState.drawMoment = plan.drawMoment || null;
    console.log(`[sync] 自动同步已启动：${plan.reason}（${plan.mode === 'fast' ? `${SYNC_FAST_SEC} 秒` : `${Math.round(SYNC_SLOW_MS / 60000)} 分钟`}一次）`);
    scheduleSync(plan.intervalMs);
  });

const syncState = {
  mode: 'idle',
  reason: '启动中',
  drawMoment: null,
  at: null,
  nextAt: null,
  failures: 0,
};

let syncTimer = null;

/** 两个彩种各自算同步节拍；任一彩种处于开奖等待窗口就用快速轮询 */
function planSync() {
  const now = cstNow();
  const plans = ['dlt', 'ssq'].map((game) =>
    syncPlan({
      now,
      latestDrawDate: latestDraw(game)?.d ?? null,
      waitMinutes: SYNC_WAIT_MIN,
      fastMs: SYNC_FAST_SEC * 1000,
      slowMs: SYNC_SLOW_MS,
      game,
    })
  );
  const fast = plans.find((p) => p.mode === 'fast');
  if (fast) {
    return { mode: 'fast', intervalMs: fast.intervalMs, reason: fast.reason, drawMoment: fast.drawMoment || null, plans };
  }
  const slow = plans.reduce((a, b) => (a.intervalMs <= b.intervalMs ? a : b), plans[0]);
  return { mode: 'slow', intervalMs: slow.intervalMs, reason: slow.reason, drawMoment: slow.drawMoment || null, plans };
}

function scheduleSync(delayMs) {
  if (!SYNC_ENABLED) return;
  clearTimeout(syncTimer);
  syncState.nextAt = new Date(Date.now() + delayMs).toISOString();
  syncTimer = setTimeout(runSyncTick, delayMs);
  syncTimer.unref?.();
}

async function runSyncTick() {
  const plan = planSync();
  syncState.mode = plan.mode;
  syncState.reason = plan.reason;
  syncState.drawMoment = plan.drawMoment || null;
  try {
    const dltRes = await syncLatest({ pageSize: 30 });
    const ssqRes = await syncSsqLatest({ pageSize: 30 });
    syncState.at = new Date().toISOString();
    let failed = false;
    if (dltRes.ok) {
      if (dltRes.added) {
        console.log(`[sync] 大乐透新增 ${dltRes.added} 期，最新 ${dltRes.latest}`);
        await ensurePrediction('dlt').catch(() => {});
      }
    } else {
      failed = true;
      console.warn('[sync] 大乐透同步失败：', dltRes.error);
    }
    if (ssqRes.ok) {
      if (ssqRes.added) {
        console.log(`[sync] 双色球新增 ${ssqRes.added} 期，最新 ${ssqRes.latest}`);
        await ensurePrediction('ssq').catch(() => {});
      }
    } else {
      failed = true;
      console.warn('[sync] 双色球同步失败：', ssqRes.error);
    }
    syncState.failures = failed ? syncState.failures + 1 : 0;
  } catch (err) {
    syncState.failures += 1;
    syncState.at = new Date().toISOString();
    console.warn('[sync] 同步异常：', err.message);
  }
  const backoff = syncState.failures ? Math.min(8, 2 ** Math.min(syncState.failures, 3)) : 1;
  const delay = plan.intervalMs * backoff;
  if (plan.mode === 'fast') console.log(`[sync] ${plan.reason}，${Math.round(delay / 1000)} 秒后再试`);
  scheduleSync(delay);
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log(`\n收到 ${signal}，正在关闭…`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}

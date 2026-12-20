// 极简 JSON 落盘存储。单进程、原子写（tmp + rename），写入串行化。
// 开奖记录按彩种分开存：大乐透 data/draws.json，双色球 data/draws-ssq.json。
import { mkdir, readFile, writeFile, rename, access, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = process.env.DATA_DIR || path.join(APP_ROOT, 'data');

const FILES = {
  draws: path.join(DATA_DIR, 'draws.json'),
  ssqDraws: path.join(DATA_DIR, 'draws-ssq.json'),
  tickets: path.join(DATA_DIR, 'tickets.json'),
  settings: path.join(DATA_DIR, 'settings.json'),
  users: path.join(DATA_DIR, 'users.json'),
  sessions: path.join(DATA_DIR, 'sessions.json'),
  predictions: path.join(DATA_DIR, 'predictions.json'),
};

const SEED_CANDIDATES = {
  dlt: [
    process.env.SEED_PATH,
    path.join(APP_ROOT, 'seed', 'draws.json'),
    path.join(APP_ROOT, 'data', 'seed.json'),
  ].filter(Boolean),
  ssq: [
    process.env.SEED_PATH_SSQ,
    path.join(APP_ROOT, 'seed', 'draws-ssq.json'),
    path.join(APP_ROOT, 'data', 'ssq-seed.json'),
  ].filter(Boolean),
};

export const store = {
  draws: [],
  drawsByIssue: new Map(),
  ssqDraws: [],
  ssqDrawsByIssue: new Map(),
  tickets: [],
  users: [],
  sessions: [],
  predictions: [],
  settings: {},
  meta: {
    lastSyncAt: null,
    lastSyncStatus: 'never',
    lastSyncError: null,
    seeded: false,
    ssq: { lastSyncAt: null, lastSyncStatus: 'never', lastSyncError: null, seeded: false },
  },
};

/** 某个彩种的开奖列表与期号索引；默认大乐透 */
function drawState(game = 'dlt') {
  return game === 'ssq'
    ? { list: store.ssqDraws, map: store.ssqDrawsByIssue, file: FILES.ssqDraws }
    : { list: store.draws, map: store.drawsByIssue, file: FILES.draws };
}

let writeChain = Promise.resolve();
function serialize(task) {
  const next = writeChain.then(task, task);
  writeChain = next.catch(() => {});
  return next;
}

async function atomicWrite(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, data, 'utf8');
  await rename(tmp, file);
}

async function readJson(file, fallback) {
  try {
    const raw = await readFile(file, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw err;
  }
}

async function exists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

function indexDraws(game = 'dlt') {
  const state = drawState(game);
  state.list.sort((a, b) => Number(a.i) - Number(b.i));
  if (game === 'ssq') store.ssqDrawsByIssue = new Map(state.list.map((d) => [d.i, d]));
  else store.drawsByIssue = new Map(state.list.map((d) => [d.i, d]));
}

async function seedGame(game) {
  const state = drawState(game);
  if (await exists(state.file)) return false;
  for (const candidate of SEED_CANDIDATES[game]) {
    if (await exists(candidate)) {
      await copyFile(candidate, state.file);
      if (game === 'ssq') store.meta.ssq.seeded = true;
      else store.meta.seeded = true;
      return true;
    }
  }
  return false;
}

export async function initStore() {
  await mkdir(DATA_DIR, { recursive: true });

  await seedGame('dlt');
  await seedGame('ssq');

  store.draws = await readJson(FILES.draws, []);
  if (!Array.isArray(store.draws)) store.draws = [];
  indexDraws('dlt');

  store.ssqDraws = await readJson(FILES.ssqDraws, []);
  if (!Array.isArray(store.ssqDraws)) store.ssqDraws = [];
  indexDraws('ssq');

  store.tickets = await readJson(FILES.tickets, []);
  if (!Array.isArray(store.tickets)) store.tickets = [];

  store.users = await readJson(FILES.users, []);
  if (!Array.isArray(store.users)) store.users = [];

  store.sessions = await readJson(FILES.sessions, []);
  if (!Array.isArray(store.sessions)) store.sessions = [];

  store.predictions = await readJson(FILES.predictions, []);
  if (!Array.isArray(store.predictions)) store.predictions = [];

  const settings = await readJson(FILES.settings, null);
  if (settings && typeof settings === 'object') store.settings = settings;

  migrateLegacyTickets();
  return store;
}

/** 某彩种全部开奖记录（升序） */
export function drawsOf(game = 'dlt') {
  return drawState(game).list;
}

export function getDraw(issue, game = 'dlt') {
  return drawState(game).map.get(String(issue)) || null;
}

/** 恢复备份时整批替换开奖记录并重建索引 */
export function replaceDraws(draws, game = 'dlt') {
  if (game === 'ssq') store.ssqDraws = draws;
  else store.draws = draws;
  indexDraws(game);
}

export function latestDraw(game = 'dlt') {
  const list = drawState(game).list;
  return list.length ? list[list.length - 1] : null;
}

export function recentDraws(limit = 10, game = 'dlt') {
  return drawState(game).list.slice(-limit).reverse();
}

/** 合并新抓取的开奖记录；返回实际新增条数 */
export function mergeDraws(incoming, game = 'dlt') {
  const state = drawState(game);
  let added = 0;
  for (const draw of incoming) {
    if (!draw || !draw.i) continue;
    const existing = state.map.get(draw.i);
    if (existing) {
      // 补全历史数据里缺失的字段（旧期次奖池为 0）
      if ((!existing.pb || existing.pb === 0) && draw.pb) existing.pb = draw.pb;
      if (!existing.pl?.length && draw.pl?.length) existing.pl = draw.pl;
      continue;
    }
    state.list.push(draw);
    state.map.set(draw.i, draw);
    added += 1;
  }
  if (added) indexDraws(game);
  return added;
}

export function saveDraws(game = 'dlt') {
  const state = drawState(game);
  return serialize(() => atomicWrite(state.file, JSON.stringify(drawState(game).list)));
}

export function saveTickets() {
  return serialize(() => atomicWrite(FILES.tickets, JSON.stringify(store.tickets, null, 0)));
}

export function saveSettings() {
  return serialize(() => atomicWrite(FILES.settings, JSON.stringify(store.settings, null, 2)));
}

export function saveUsers() {
  return serialize(() => atomicWrite(FILES.users, JSON.stringify(store.users, null, 1)));
}

export function savePredictions() {
  return serialize(() => atomicWrite(FILES.predictions, JSON.stringify(store.predictions, null, 0)));
}

export function saveSessions() {
  return serialize(() => atomicWrite(FILES.sessions, JSON.stringify(store.sessions, null, 0)));
}

/**
 * 老数据迁移：上一版用自由文本 member 存「谁买的」，现在改成 userId。
 * 这里只把 member 原样保留成 legacyMember 供管理员认领，不猜测归属。
 */
function migrateLegacyTickets() {
  let changed = false;
  for (const t of store.tickets) {
    if (t.userId === undefined) {
      t.userId = null;
      if (t.member && !t.legacyMember) t.legacyMember = t.member;
      delete t.member;
      changed = true;
    }
  }
  if (changed) saveTickets().catch(() => {});
  return changed;
}

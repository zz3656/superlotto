// 极简 JSON 落盘存储。单进程、原子写（tmp + rename），写入串行化。
import { mkdir, readFile, writeFile, rename, access, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = process.env.DATA_DIR || path.join(APP_ROOT, 'data');

const FILES = {
  draws: path.join(DATA_DIR, 'draws.json'),
  tickets: path.join(DATA_DIR, 'tickets.json'),
  settings: path.join(DATA_DIR, 'settings.json'),
  users: path.join(DATA_DIR, 'users.json'),
  sessions: path.join(DATA_DIR, 'sessions.json'),
  predictions: path.join(DATA_DIR, 'predictions.json'),
};

const SEED_CANDIDATES = [
  process.env.SEED_PATH,
  path.join(APP_ROOT, 'seed', 'draws.json'),
  path.join(APP_ROOT, 'data', 'seed.json'),
].filter(Boolean);

export const store = {
  draws: [],
  drawsByIssue: new Map(),
  tickets: [],
  users: [],
  sessions: [],
  predictions: [],
  settings: {},
  meta: { lastSyncAt: null, lastSyncStatus: 'never', lastSyncError: null, seeded: false },
};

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

function indexDraws() {
  store.draws.sort((a, b) => Number(a.i) - Number(b.i));
  store.drawsByIssue = new Map(store.draws.map((d) => [d.i, d]));
}

export async function initStore() {
  await mkdir(DATA_DIR, { recursive: true });

  if (!(await exists(FILES.draws))) {
    for (const candidate of SEED_CANDIDATES) {
      if (await exists(candidate)) {
        await copyFile(candidate, FILES.draws);
        store.meta.seeded = true;
        break;
      }
    }
  }

  store.draws = await readJson(FILES.draws, []);
  if (!Array.isArray(store.draws)) store.draws = [];
  indexDraws();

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

export function getDraw(issue) {
  return store.drawsByIssue.get(String(issue)) || null;
}

/** 恢复备份时整批替换开奖记录并重建索引 */
export function replaceDraws(draws) {
  store.draws = draws;
  indexDraws();
}

export function latestDraw() {
  return store.draws.length ? store.draws[store.draws.length - 1] : null;
}

export function recentDraws(limit = 10) {
  return store.draws.slice(-limit).reverse();
}

/** 合并新抓取的开奖记录；返回实际新增条数 */
export function mergeDraws(incoming) {
  let added = 0;
  for (const draw of incoming) {
    if (!draw || !draw.i) continue;
    const existing = store.drawsByIssue.get(draw.i);
    if (existing) {
      // 补全历史数据里缺失的字段（旧期次奖池为 0）
      if ((!existing.pb || existing.pb === 0) && draw.pb) existing.pb = draw.pb;
      if (!existing.pl?.length && draw.pl?.length) existing.pl = draw.pl;
      continue;
    }
    store.draws.push(draw);
    store.drawsByIssue.set(draw.i, draw);
    added += 1;
  }
  if (added) indexDraws();
  return added;
}

export function saveDraws() {
  return serialize(() => atomicWrite(FILES.draws, JSON.stringify(store.draws)));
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

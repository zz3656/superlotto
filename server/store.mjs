// 极简 JSON 落盘存储。单进程、原子写（tmp + rename），写入串行化。
import { mkdir, readFile, writeFile, rename, access, copyFile } from 'node:fs/promises';
import path from 'node:path';

const ROOT = process.cwd();
export const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');

const FILES = {
  draws: path.join(DATA_DIR, 'draws.json'),
  tickets: path.join(DATA_DIR, 'tickets.json'),
  settings: path.join(DATA_DIR, 'settings.json'),
};

const SEED_CANDIDATES = [
  process.env.SEED_PATH,
  path.join(ROOT, 'seed', 'draws.json'),
  path.join(ROOT, 'data', 'seed.json'),
  '/app/seed/draws.json',
].filter(Boolean);

export const store = {
  draws: [],
  drawsByIssue: new Map(),
  tickets: [],
  settings: { members: [], pinRequired: false },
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

  const settings = await readJson(FILES.settings, null);
  if (settings && typeof settings === 'object') {
    store.settings = { members: [], ...settings };
  }
  if (!Array.isArray(store.settings.members)) store.settings.members = [];

  store.settings.pinRequired = Boolean(process.env.ACCESS_PIN);
  return store;
}

export function getDraw(issue) {
  return store.drawsByIssue.get(String(issue)) || null;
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

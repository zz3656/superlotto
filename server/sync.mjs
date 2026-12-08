// 官方开奖数据同步：中国体彩网 webapi（gameNo=85 即超级大乐透）
import { mergeDraws, saveDraws, store, latestDraw } from './store.mjs';

const API = 'https://webapi.sporttery.cn/gateway/lottery/getHistoryPageListV1.qry';
const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Referer: 'https://static.sporttery.cn/',
  Origin: 'https://static.sporttery.cn',
  Accept: 'application/json, text/plain, */*',
};

const toNumber = (value) => {
  const n = Number(String(value ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

export function normalizeDraw(item) {
  const numbers = String(item.lotteryDrawResult || '')
    .trim()
    .split(/\s+/)
    .map((x) => Number(x))
    .filter((n) => Number.isFinite(n));
  if (numbers.length < 7) return null;

  const pl = [];
  for (const row of item.prizeLevelList || []) {
    const name = row.prizeLevel;
    if (!name || name.includes('派奖')) continue;
    const amount = toNumber(row.stakeAmount);
    const count = toNumber(row.stakeCount);
    if (amount == null || count == null) continue;
    pl.push([name, amount, count]);
  }

  return {
    i: String(item.lotteryDrawNum),
    d: item.lotteryDrawTime,
    f: numbers.slice(0, 5).sort((a, b) => a - b),
    b: numbers.slice(5, 7).sort((a, b) => a - b),
    pb: toNumber(item.poolBalance),
    pa: toNumber(item.poolBalanceAfterdraw),
    pl,
  };
}

async function fetchPage(pageNo, pageSize = 100, { timeout = 15000 } = {}) {
  const url = `${API}?gameNo=85&provinceId=0&pageSize=${pageSize}&isVerify=1&pageNo=${pageNo}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, { headers: HEADERS, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    const value = body?.value;
    if (!value || !Array.isArray(value.list)) throw new Error('返回结构异常');
    return value.list;
  } finally {
    clearTimeout(timer);
  }
}

function markSync(status, error = null) {
  store.meta.lastSyncStatus = status;
  store.meta.lastSyncError = error ? String(error.message || error) : null;
  if (status === 'ok') store.meta.lastSyncAt = new Date().toISOString();
}

/** 只拉最近一页，用于定时轮询 */
export async function syncLatest({ pageSize = 30 } = {}) {
  try {
    const list = await fetchPage(1, pageSize);
    const added = mergeDraws(list.map(normalizeDraw).filter(Boolean));
    if (added) await saveDraws();
    markSync('ok');
    return { ok: true, added, latest: latestDraw()?.i ?? null };
  } catch (err) {
    markSync('error', err);
    return { ok: false, added: 0, error: String(err.message || err) };
  }
}

/** 全量回补历史（首次部署或数据缺失时使用） */
export async function syncAll({ maxPages = 40, pageSize = 100 } = {}) {
  let added = 0;
  try {
    for (let page = 1; page <= maxPages; page += 1) {
      const list = await fetchPage(page, pageSize);
      if (!list.length) break;
      added += mergeDraws(list.map(normalizeDraw).filter(Boolean));
      if (list.length < pageSize) break;
      await new Promise((r) => setTimeout(r, 350));
    }
    if (added) await saveDraws();
    markSync('ok');
    return { ok: true, added, total: store.draws.length };
  } catch (err) {
    markSync('error', err);
    return { ok: false, added, error: String(err.message || err) };
  }
}

/** 是否值得全量回补：数据条数明显少于官方总期数时 */
export function needsBackfill(knownTotal = 2900) {
  return store.draws.length < knownTotal - 30;
}

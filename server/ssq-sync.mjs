// 双色球官方开奖数据同步：中国福利彩票官网（cwl.gov.cn）开奖公告接口。
import { mergeDraws, saveDraws, latestDraw, store } from './store.mjs';

const API = 'https://www.cwl.gov.cn/cwl_admin/front/cwlkj/search/kjxx/findDrawNotice';
const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Referer: 'https://www.cwl.gov.cn/',
  Accept: 'application/json, text/plain, */*',
};

const LEVEL_NAMES = { 1: '一等奖', 2: '二等奖', 3: '三等奖', 4: '四等奖', 5: '五等奖', 6: '六等奖' };

const toNumber = (value) => {
  const n = Number(String(value ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

/** 官方一行开奖公告 → 站内存储格式 */
export function normalizeSsqDraw(item) {
  const code = String(item?.code || '').trim();
  if (!/^\d{7}$/.test(code)) return null;
  const reds = String(item.red || '')
    .split(',')
    .map((x) => Number(x.trim()))
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  if (reds.length !== 6 || new Set(reds).size !== 6 || reds.some((n) => n < 1 || n > 33)) return null;
  const blue = Number(String(item.blue || '').trim());
  if (!Number.isInteger(blue) || blue < 1 || blue > 16) return null;
  const date = String(item.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;

  const pl = [];
  for (const row of item.prizegrades || []) {
    const type = Number(row?.type);
    const name = LEVEL_NAMES[type];
    if (!name) continue;
    const amount = toNumber(row.typemoney);
    const count = toNumber(row.typenum);
    if (amount == null || count == null) continue;
    pl.push([name, amount, count]);
  }

  // 特别规定期间的福运奖：官方公布 fyjCount（注数）与 fyjMoney（单注奖金，5 元）
  const fyAmount = toNumber(item.fyjMoney);
  const fyCount = toNumber(item.fyjCount);
  const fy = fyAmount != null && fyAmount > 0 ? fyAmount : 0;
  if (fy > 0) pl.push(['福运奖', fy, fyCount ?? 0]);

  return {
    i: code,
    d: date,
    f: reds,
    b: [blue],
    pb: toNumber(item.poolmoney),
    sales: toNumber(item.sales),
    pl,
    fy,
    fyc: fy > 0 ? fyCount ?? 0 : 0,
  };
}

async function fetchPage(pageNo, pageSize = 100, { timeout = 15000 } = {}) {
  const url = `${API}?name=ssq&issueCount=&issueStart=&issueEnd=&dayStart=&dayEnd=&pageNo=${pageNo}&pageSize=${pageSize}&week=&systemType=PC`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, { headers: HEADERS, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    if (body?.state !== 0 || !Array.isArray(body.result)) throw new Error(body?.message || '返回结构异常');
    return body.result;
  } finally {
    clearTimeout(timer);
  }
}

function markSync(status, error = null) {
  store.meta.ssq.lastSyncStatus = status;
  store.meta.ssq.lastSyncError = error ? String(error.message || error) : null;
  if (status === 'ok') store.meta.ssq.lastSyncAt = new Date().toISOString();
}

/** 只拉最新一页，用于定时轮询 */
export async function syncSsqLatest({ pageSize = 30 } = {}) {
  try {
    const list = await fetchPage(1, pageSize);
    const added = mergeDraws(list.map(normalizeSsqDraw).filter(Boolean), 'ssq');
    if (added) await saveDraws('ssq');
    markSync('ok');
    return { ok: true, added, latest: latestDraw('ssq')?.i ?? null };
  } catch (err) {
    markSync('error', err);
    return { ok: false, added: 0, error: String(err.message || err) };
  }
}

/** 全量回补历史（首次部署或数据缺失时使用） */
export async function syncSsqAll({ maxPages = 40, pageSize = 100 } = {}) {
  let added = 0;
  try {
    for (let page = 1; page <= maxPages; page += 1) {
      const list = await fetchPage(page, pageSize);
      if (!list.length) break;
      added += mergeDraws(list.map(normalizeSsqDraw).filter(Boolean), 'ssq');
      if (list.length < pageSize) break;
      await new Promise((r) => setTimeout(r, 350));
    }
    if (added) await saveDraws('ssq');
    markSync('ok');
    return { ok: true, added, total: store.ssqDraws.length };
  } catch (err) {
    markSync('error', err);
    return { ok: false, added, error: String(err.message || err) };
  }
}

// 抓取中国福利彩票官网双色球历史开奖并写入 data/ssq-seed.json（首次启动的内置种子）
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { normalizeSsqDraw } from '../server/ssq-sync.mjs';

const API = 'https://www.cwl.gov.cn/cwl_admin/front/cwlkj/search/kjxx/findDrawNotice';
const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Referer: 'https://www.cwl.gov.cn/',
  Accept: 'application/json, text/plain, */*',
};

const out = path.join(process.cwd(), 'data', 'ssq-seed.json');
const rows = [];

for (let page = 1; page <= 40; page += 1) {
  const url = `${API}?name=ssq&issueCount=&issueStart=&issueEnd=&dayStart=&dayEnd=&pageNo=${page}&pageSize=100&week=&systemType=PC`;
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`HTTP ${res.status}（第 ${page} 页）`);
  const body = await res.json();
  if (body?.state !== 0) throw new Error(`官方接口返回异常：${body?.message || ''}`);
  const list = body.result || [];
  if (!list.length) break;
  rows.push(...list.map(normalizeSsqDraw).filter(Boolean));
  process.stdout.write(`\r已抓取 ${rows.length} 期 / 官方共 ${body.total ?? '?'} 期`);
  if (list.length < 100) break;
  await new Promise((r) => setTimeout(r, 350));
}

rows.sort((a, b) => Number(a.i) - Number(b.i));
const dedup = [];
for (const row of rows) if (!dedup.length || dedup[dedup.length - 1].i !== row.i) dedup.push(row);

await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, JSON.stringify(dedup));
console.log(`\n写入 ${out}：${dedup.length} 期，${(JSON.stringify(dedup).length / 1024 / 1024).toFixed(2)} MB`);
console.log(`范围 ${dedup[0].i}（${dedup[0].d}）— ${dedup[dedup.length - 1].i}（${dedup[dedup.length - 1].d}）`);

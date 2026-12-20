import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import {
  evaluate,
  rulesForIssue,
  currentRuleset,
  levelProbabilities,
  fixedExpectedValue,
  TOTAL_COMBOS,
  isSpecialDraw,
} from '../server/ssq-rules.mjs';
import { computeStats, statsContext } from '../server/stats.mjs';
import { generate, combinationCount, ticketCost, validateFilters, singleTicketOdds, STRATEGIES } from '../server/generate.mjs';
import { predictIssue, baselineTickets } from '../server/predict.mjs';
import { nextDrawInfo, syncPlan } from '../server/schedule.mjs';
import { normalizeSsqDraw } from '../server/ssq-sync.mjs';

const seed = JSON.parse(await readFile(path.join(process.cwd(), 'data', 'ssq-seed.json'), 'utf8'));
const byIssue = new Map(seed.map((d) => [d.i, d]));
const cst = (y, m, d, hh = 0, mm = 0) => new Date(Date.UTC(y, m - 1, d, hh, mm));

function ticketFor(draw, redHits, blueHit) {
  const reds = draw.f.slice(0, redHits);
  for (let n = 1; n <= 33 && reds.length < 6; n += 1) if (!draw.f.includes(n)) reds.push(n);
  const blue = blueHit ? draw.b[0] : (draw.b[0] % 16) + 1;
  return { front: reds.sort((a, b) => a - b), back: [blue] };
}

test('双色球规则版本：2026014 期起为 2026 版（含特别规定）', () => {
  assert.equal(rulesForIssue('2026013').key, 'v2013');
  assert.equal(rulesForIssue('2026014').key, 'v2026');
  assert.equal(rulesForIssue('2026145').key, 'v2026');
  assert.equal(currentRuleset().key, 'v2026');
});

test('概率表：总组合 17,721,088，基础 6 个奖级中奖组合 1,188,988', () => {
  assert.equal(TOTAL_COMBOS, 17721088);
  const p = levelProbabilities(currentRuleset());
  assert.equal(p.total, 17721088);
  assert.equal(p.rows[0].count, 1);
  assert.equal(p.rows[0].oneIn, 17721088);
  const baseSum = p.rows.filter((r) => !r.specialOnly).reduce((s, r) => s + r.count, 0);
  assert.equal(baseSum, 1188988);
  assert.ok(Math.abs(p.winProbability - 1188988 / 17721088) < 1e-12);
  const ev = fixedExpectedValue(currentRuleset());
  assert.ok(ev > 0.4 && ev < 0.6, `固定奖期望 ${ev}`);
  assert.deepEqual(singleTicketOdds('ssq'), { total: 17721088, firstPrize: 1 / 17721088, oneIn: 17721088 });
});

test('固定奖金额与官方数据 2103 期全部一致', () => {
  const expected = { 三等奖: 3000, 四等奖: 200, 五等奖: 10, 六等奖: 5 };
  for (const draw of seed) {
    for (const [name, amount] of Object.entries(expected)) {
      const row = draw.pl.find((r) => r[0] === name);
      assert.ok(row, `第 ${draw.i} 期缺少 ${name}`);
      assert.equal(row[1], amount, `第 ${draw.i} 期 ${name}`);
    }
    if (draw.fy > 0) {
      const f = draw.pl.find((r) => r[0] === '福运奖');
      assert.ok(f, `第 ${draw.i} 期缺少福运奖`);
      assert.equal(f[1], 5);
    }
  }
});

test('特别规定期间：福运奖只出现在 2026014–2026075 期', () => {
  const special = seed.filter((d) => d.fy > 0).map((d) => d.i);
  assert.equal(special.length, 62);
  assert.equal(special[0], '2026014');
  assert.equal(special[special.length - 1], '2026075');
  assert.equal(isSpecialDraw(byIssue.get('2026013')), false);
  assert.equal(isSpecialDraw(byIssue.get('2026014')), true);
  assert.equal(isSpecialDraw(byIssue.get('2026076')), false);
});

test('奖级判定：全部中奖条件', () => {
  const draw = byIssue.get('2026145'); // 非特别规定期间
  const cases = [
    [6, 1, 1, '一等奖', 1111111],
    [6, 0, 2, '二等奖', 47911],
    [5, 1, 3, '三等奖', 3000],
    [5, 0, 4, '四等奖', 200],
    [4, 1, 4, '四等奖', 200],
    [4, 0, 5, '五等奖', 10],
    [3, 1, 5, '五等奖', 10],
    [2, 1, 6, '六等奖', 5],
    [1, 1, 6, '六等奖', 5],
    [0, 1, 6, '六等奖', 5],
  ];
  for (const [rh, bh, level, name, amount] of cases) {
    const r = evaluate(ticketFor(draw, rh, bh), draw);
    assert.equal(r.level, level, `${rh}+${bh} 应为 ${name}`);
    assert.equal(r.name, name);
    assert.equal(r.baseAmount, amount);
    assert.equal(r.amount, amount);
    assert.equal(r.won, true);
  }
  for (const [rh, bh] of [[3, 0], [2, 0], [1, 0], [0, 0]]) {
    const r = evaluate(ticketFor(draw, rh, bh), draw);
    assert.equal(r.won, false, `${rh}+${bh} 非特别期间不中奖`);
  }
});

test('特别规定期间 3+0 得福运奖 5 元', () => {
  const draw = byIssue.get('2026014');
  const r = evaluate(ticketFor(draw, 3, 0), draw);
  assert.equal(r.won, true);
  assert.equal(r.name, '福运奖');
  assert.equal(r.amount, 5);
  assert.equal(r.special, true);
  // 3+1 仍为五等奖 10 元，不被福运奖抢占
  const five = evaluate(ticketFor(draw, 3, 1), draw);
  assert.equal(five.name, '五等奖');
  assert.equal(five.amount, 10);
  // 同一注在非特别规定期间没有福运奖
  const normal = evaluate(ticketFor(draw, 3, 0), byIssue.get('2026013'));
  assert.equal(normal.won, false);
});

test('倍数：浮动奖与固定奖都按倍数相乘', () => {
  const draw = byIssue.get('2026145');
  const a = evaluate(ticketFor(draw, 3, 1), draw, { multiple: 3 });
  assert.equal(a.amount, 30);
  const b = evaluate(ticketFor(draw, 6, 1), draw, { multiple: 5 });
  assert.equal(b.amount, 1111111 * 5);
});

test('双色球统计：33 红 + 16 蓝，和值理论均值 102', () => {
  const stats = computeStats(seed, 100, 'ssq');
  assert.equal(stats.game, 'ssq');
  assert.equal(stats.front.numbers.length, 33);
  assert.equal(stats.back.numbers.length, 16);
  assert.equal(stats.front.numbers.reduce((s, r) => s + r.count, 0), 600);
  assert.equal(stats.back.numbers.reduce((s, r) => s + r.count, 0), 100);
  assert.ok(Math.abs(stats.sum.theoryMean - 102) < 1e-9);
  assert.ok(Math.abs(stats.backSum.theoryMean - 8.5) < 1e-9);
  assert.equal(stats.odd.rows.length, 7);
  assert.equal(stats.big.rows.length, 7);
  assert.equal(stats.consecutive.rows.length, 6);
  assert.equal(stats.repeat.rows.length, 7);
  assert.ok(Math.abs(stats.odd.rows.reduce((s, r) => s + r.theory, 0) - 1) < 1e-12);
  // 最新一期红球遗漏为 0
  const latest = seed[seed.length - 1];
  for (const n of latest.f) assert.equal(stats.front.numbers.find((r) => r.n === n).omission, 0);
});

test('统计上下文：大乐透与双色球互不影响', () => {
  const ctxSsq = statsContext(seed, 100, 'ssq');
  assert.equal(ctxSsq.game, 'ssq');
  assert.equal(ctxSsq.front.length, 33);
  assert.equal(ctxSsq.back.length, 16);
});

test('双色球选号：7 种策略都生成合法的 6 红 + 1 蓝，每注 2 元', () => {
  const ctx = statsContext(seed, 100, 'ssq');
  for (const s of STRATEGIES) {
    const result = generate({ ctx, strategy: s.key, count: 5, seed: 42 });
    assert.equal(result.count, 5, `${s.name} 未生成 5 注`);
    assert.equal(result.game, 'ssq');
    assert.equal(result.totalCost, 10);
    const seen = new Set();
    for (const t of result.tickets) {
      assert.equal(t.front.length, 6);
      assert.equal(new Set(t.front).size, 6);
      assert.equal(t.back.length, 1);
      assert.ok(t.front.every((n) => n >= 1 && n <= 33));
      assert.ok(t.back.every((n) => n >= 1 && n <= 16));
      assert.ok(t.front.every((n, i) => i === 0 || t.front[i - 1] < n));
      const key = `${t.front.join()}|${t.back.join()}`;
      assert.ok(!seen.has(key));
      seen.add(key);
      assert.ok(t.reasons.length > 0);
    }
  }
});

test('双色球选号：忽略追加（无追加投注），约束与排除生效', () => {
  const ctx = statsContext(seed, 100, 'ssq');
  const result = generate({
    ctx,
    strategy: 'custom',
    count: 5,
    append: true,
    seed: 9,
    filters: { excludeFront: [1, 2, 3], mustFront: [33], excludeBack: [1], mustBack: [8], sumMin: 80, sumMax: 130 },
  });
  assert.equal(result.append, false);
  assert.equal(result.unitCost, 2);
  assert.equal(result.totalCost, 10);
  assert.equal(result.tickets.length, 5);
  for (const t of result.tickets) {
    assert.ok(![1, 2, 3].some((n) => t.front.includes(n)));
    assert.ok(t.front.includes(33));
    assert.ok(!t.back.includes(1));
    assert.ok(t.back.includes(8));
    assert.ok(t.profile.sum >= 80 && t.profile.sum <= 130);
  }
  // 非法范围被拒绝
  assert.ok(!validateFilters({ sumMin: 100, sumMax: 80 }, 'custom', 'ssq').ok);
  assert.ok(!validateFilters({ mustBack: [1, 2] }, 'custom', 'ssq').ok, '蓝球必含最多 1 个');
  const bad = generate({ ctx, strategy: 'custom', count: 1, game: 'ssq', filters: { sumMin: 999 } });
  assert.equal(bad.count, 0);
  assert.ok(bad.problems.length > 0);
});

test('双色球复式/胆拖注数', () => {
  // 红复式 7 个 + 蓝 1 个 = C(7,6)=7 注
  assert.equal(combinationCount({ frontTuo: [1, 2, 3, 4, 5, 6, 7], backTuo: [8], game: 'ssq' }).count, 7);
  // 蓝复式 红 6 + 蓝 3 = 3 注
  assert.equal(combinationCount({ frontTuo: [1, 2, 3, 4, 5, 6], backTuo: [1, 2, 3], game: 'ssq' }).count, 3);
  // 双区复式 红 7 + 蓝 2 = 14 注
  assert.equal(combinationCount({ frontTuo: [1, 2, 3, 4, 5, 6, 7], backTuo: [1, 2], game: 'ssq' }).count, 14);
  // 胆拖 2 胆 5 拖 + 蓝 1 = C(5,4)=5 注
  assert.equal(combinationCount({ frontDan: [1, 2], frontTuo: [3, 4, 5, 6, 7], backTuo: [8], game: 'ssq' }).count, 5);
  // 胆拖 2 胆 5 拖 + 蓝 2 = 10 注
  assert.equal(combinationCount({ frontDan: [1, 2], frontTuo: [3, 4, 5, 6, 7], backTuo: [8, 9], game: 'ssq' }).count, 10);
  // 胆+拖 < 7 不收
  const tooFew = combinationCount({ frontDan: [1, 2], frontTuo: [3, 4, 5, 6], backTuo: [8], game: 'ssq' });
  assert.equal(tooFew.valid, false);
  // 蓝球不支持胆码
  const blueDan = combinationCount({ frontTuo: [1, 2, 3, 4, 5, 6], backDan: [1], backTuo: [2], game: 'ssq' });
  assert.equal(blueDan.valid, false);
  // 超过 20000 元告警
  const cost = ticketCost({ count: 10001, append: true, game: 'ssq' });
  assert.equal(cost.unit, 2);
  assert.ok(cost.warnings.some((w) => w.includes('20000')));
});

test('双色球预测：可复现、合法、基线 20 注随机', () => {
  const ctx = statsContext(seed, 100, 'ssq');
  const a = predictIssue({ issue: '2026146', ctx });
  const b = predictIssue({ issue: '2026146', ctx });
  assert.deepEqual(a.front, b.front);
  assert.deepEqual(a.back, b.back);
  assert.equal(a.game, 'ssq');
  assert.equal(a.front.length, 6);
  assert.equal(a.back.length, 1);
  assert.ok(a.front.every((n) => n >= 1 && n <= 33));
  assert.ok(a.back[0] >= 1 && a.back[0] <= 16);
  assert.equal(a.basedOn.draws, seed[seed.length - 1].i);
  const base = baselineTickets({ issue: '2026146', count: 20, game: 'ssq' });
  assert.equal(base.length, 20);
  for (const t of base) {
    assert.equal(t.front.length, 6);
    assert.equal(t.back.length, 1);
    assert.ok(t.front.every((n) => n >= 1 && n <= 33));
    assert.ok(t.back[0] >= 1 && t.back[0] <= 16);
  }
});

test('双色球开奖时间：每周二、四、日 21:15，20:00 停售', () => {
  const latest = { i: '2026145', d: '2026-12-17' };
  // 2026-12-20 是周日
  const before = nextDrawInfo({ now: cst(2026, 12, 20, 12, 0), latest, game: 'ssq' });
  assert.equal(before.issue, '2026146');
  assert.equal(before.date, '2026-12-20');
  assert.equal(before.weekday, '周日');
  assert.equal(before.drawAt, '21:15');
  assert.equal(before.saleCutoff, '20:00');
  assert.equal(before.saleOpen, true);
  // 20:30 已停售未开奖
  const closed = nextDrawInfo({ now: cst(2026, 12, 20, 20, 30), latest, game: 'ssq' });
  assert.equal(closed.saleOpen, false);
  assert.equal(closed.pending, false);
  // 21:20 已到开奖时间但未入库 → 等待该期
  const waiting = nextDrawInfo({ now: cst(2026, 12, 20, 21, 20), latest, game: 'ssq' });
  assert.equal(waiting.issue, '2026146');
  assert.equal(waiting.pending, true);
  // 开奖结果入库后 → 下一期周二 2026147
  const synced = nextDrawInfo({ now: cst(2026, 12, 20, 22, 0), latest: { i: '2026146', d: '2026-12-20' }, game: 'ssq' });
  assert.equal(synced.issue, '2026147');
  assert.equal(synced.weekday, '周二');
  assert.equal(synced.date, '2026-12-22');
  // 同步节拍：周日 21:20 未出结果 → 快速轮询
  const plan = syncPlan({ now: cst(2026, 12, 20, 21, 20), latestDrawDate: '2026-12-17', game: 'ssq' });
  assert.equal(plan.mode, 'fast');
  // 大乐透同一时刻（周日非开奖日）仍是慢速（若大乐透最近开奖日是周六 12-19 已入库）
  assert.equal(syncPlan({ now: cst(2026, 12, 20, 21, 20), latestDrawDate: '2026-12-19', game: 'dlt' }).mode, 'slow');
});

test('官方接口字段归一化：红球排序、蓝球单值、奖级与特别规定', () => {
  const raw = {
    name: '双色球',
    code: '2026145',
    date: '2026-12-17(四)',
    week: '四',
    red: '32,04,09,10,14,22',
    blue: '10',
    sales: '402824472',
    poolmoney: '1283325030',
    fyjCount: '',
    fyjMoney: '',
    specialRuleInfo: '',
    prizegrades: [
      { type: 1, typenum: '90', typemoney: '1111111' },
      { type: 2, typenum: '467', typemoney: '47911' },
      { type: 3, typenum: '3387', typemoney: '3000' },
      { type: 4, typenum: '127253', typemoney: '200' },
      { type: 5, typenum: '2074304', typemoney: '10' },
      { type: 6, typenum: '10306103', typemoney: '5' },
      { type: 7, typenum: '', typemoney: '' },
    ],
  };
  const d = normalizeSsqDraw(raw);
  assert.equal(d.i, '2026145');
  assert.equal(d.d, '2026-12-17');
  assert.deepEqual(d.f, [4, 9, 10, 14, 22, 32]);
  assert.deepEqual(d.b, [10]);
  assert.equal(d.pb, 1283325030);
  assert.equal(d.sales, 402824472);
  assert.equal(d.fy, 0);
  assert.equal(d.fyc, 0);
  assert.equal(d.pl.length, 6);
  assert.deepEqual(d.pl[0], ['一等奖', 1111111, 90]);
  assert.ok(!d.pl.some((r) => r[0] === '福运奖'), 'type 7 空白不能当奖级');

  const special = normalizeSsqDraw({ ...raw, code: '2026014', fyjCount: '9373173', fyjMoney: '5' });
  assert.equal(special.fy, 5);
  assert.equal(special.fyc, 9373173);
  assert.deepEqual(special.pl.at(-1), ['福运奖', 5, 9373173]);

  // 非法数据直接丢弃
  assert.equal(normalizeSsqDraw({ ...raw, red: '01,02,03' }), null);
  assert.equal(normalizeSsqDraw({ ...raw, blue: '17' }), null);
  assert.equal(normalizeSsqDraw({ ...raw, code: '26145' }), null);
  assert.equal(normalizeSsqDraw({ ...raw, date: 'bad' }), null);
});

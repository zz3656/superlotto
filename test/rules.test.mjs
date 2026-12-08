import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import {
  RULESETS,
  rulesForIssue,
  evaluate,
  levelProbabilities,
  fixedExpectedValue,
  isHighPool,
  TOTAL_COMBOS,
} from '../server/rules.mjs';

const seed = JSON.parse(await readFile(path.join(process.cwd(), 'data', 'seed.json'), 'utf8'));
const byIssue = new Map(seed.map((d) => [d.i, d]));

test('期号到规则版本的映射覆盖三次规则变更', () => {
  assert.equal(rulesForIssue('07001').key, 'v2007');
  assert.equal(rulesForIssue('19018').key, 'v2007');
  assert.equal(rulesForIssue('19019').key, 'v2019');
  assert.equal(rulesForIssue('26013').key, 'v2019');
  assert.equal(rulesForIssue('26014').key, 'v2026');
  assert.equal(rulesForIssue('26140').key, 'v2026');
});

test('2026 版：13 个中奖条件全部落在 7 个奖级里，且覆盖所有 18 种命中组合', () => {
  const seen = new Set();
  for (const level of RULESETS.v2026.levels) {
    for (const [a, b] of level.conditions) {
      const key = `${a}+${b}`;
      assert.ok(!seen.has(key), `命中组合 ${key} 被重复计入`);
      seen.add(key);
    }
  }
  assert.equal(seen.size, 13);
});

test('概率表：各奖级组合数之和等于中奖组合数，一等奖 1/21425712', () => {
  for (const ruleset of Object.values(RULESETS)) {
    const prob = levelProbabilities(ruleset);
    const sum = prob.rows.reduce((s, r) => s + r.count, 0);
    assert.equal(sum, prob.winCount, `${ruleset.key} 组合数不闭合`);
    assert.ok(prob.winCount > 0 && prob.winCount < TOTAL_COMBOS);
    assert.equal(prob.rows[0].count, 1);
    assert.equal(prob.rows[0].oneIn, 21425712);
    assert.equal(prob.total, TOTAL_COMBOS);
  }
  const p2026 = levelProbabilities(RULESETS.v2026);
  assert.equal(p2026.winCount, 1429197);
  assert.ok(Math.abs(p2026.winProbability - 1429197 / TOTAL_COMBOS) < 1e-12);
  assert.ok(Math.abs(p2026.winOneIn - 14.99) < 0.01);
});

test('固定奖金额与官方历史数据逐期一致（2026 版，全部 127 期）', () => {
  const draws = seed.filter((d) => Number(d.i) >= 26014);
  assert.ok(draws.length >= 120);
  for (const draw of draws) {
    const high = isHighPool(RULESETS.v2026, draw.pb);
    const expected = high
      ? { 三等奖: 6666, 四等奖: 380, 五等奖: 200, 六等奖: 18, 七等奖: 7 }
      : { 三等奖: 5000, 四等奖: 300, 五等奖: 150, 六等奖: 15, 七等奖: 5 };
    for (const [name, amount] of Object.entries(expected)) {
      const row = draw.pl.find((r) => r[0] === name);
      assert.ok(row, `第 ${draw.i} 期缺少 ${name}`);
      assert.equal(row[1], amount, `第 ${draw.i} 期 ${name} 应为 ${amount}，官方为 ${row[1]}`);
    }
  }
});

test('固定奖金额与官方历史数据一致（2019 版，抽样 30 期）', () => {
  const draws = seed.filter((d) => Number(d.i) >= 19019 && Number(d.i) <= 26013).slice(-30);
  const expected = { 三等奖: 10000, 四等奖: 3000, 五等奖: 300, 六等奖: 200, 七等奖: 100, 八等奖: 15, 九等奖: 5 };
  for (const draw of draws) {
    for (const [name, amount] of Object.entries(expected)) {
      const row = draw.pl.find((r) => r[0] === name);
      assert.ok(row, `第 ${draw.i} 期缺少 ${name}`);
      assert.equal(row[1], amount, `第 ${draw.i} 期 ${name}`);
    }
  }
});

test('固定奖金额与官方历史数据一致（2007 版，抽样 20 期）', () => {
  const draws = seed.filter((d) => Number(d.i) < 19019).slice(-20);
  const expected = { 四等奖: 200, 五等奖: 10, 六等奖: 5 };
  for (const draw of draws) {
    for (const [name, amount] of Object.entries(expected)) {
      const row = draw.pl.find((r) => r[0] === name);
      assert.ok(row, `第 ${draw.i} 期缺少 ${name}`);
      assert.equal(row[1], amount, `第 ${draw.i} 期 ${name}`);
    }
  }
});

function ticketWith(draw, frontHits, backHits) {
  const front = draw.f.slice(0, frontHits);
  const pool = [];
  for (let n = 1; n <= 35 && front.length < 5; n += 1) if (!draw.f.includes(n)) pool.push(n);
  while (front.length < 5) front.push(pool.shift());
  const back = draw.b.slice(0, backHits);
  const backPool = [];
  for (let n = 1; n <= 12 && back.length < 2; n += 1) if (!draw.b.includes(n)) backPool.push(n);
  while (back.length < 2) back.push(backPool.shift());
  return { front: front.sort((a, b) => a - b), back: back.sort((a, b) => a - b) };
}

test('2026 版奖级判定：13 个条件逐一对上', () => {
  const draw = byIssue.get('26140');
  const cases = [
    [5, 2, 1, '一等奖'],
    [5, 1, 2, '二等奖'],
    [5, 0, 3, '三等奖'],
    [4, 2, 3, '三等奖'],
    [4, 1, 4, '四等奖'],
    [4, 0, 5, '五等奖'],
    [3, 2, 5, '五等奖'],
    [3, 1, 6, '六等奖'],
    [2, 2, 6, '六等奖'],
    [3, 0, 7, '七等奖'],
    [2, 1, 7, '七等奖'],
    [1, 2, 7, '七等奖'],
    [0, 2, 7, '七等奖'],
  ];
  for (const [fh, bh, level, name] of cases) {
    const t = ticketWith(draw, fh, bh);
    const result = evaluate(t, draw);
    assert.equal(result.frontHit, fh, `${fh}+${bh} 前区命中数不符`);
    assert.equal(result.backHit, bh, `${fh}+${bh} 后区命中数不符`);
    assert.equal(result.level, level, `${fh}+${bh} 应为 ${name}`);
    assert.equal(result.name, name);
  }
});

test('未中奖组合判定', () => {
  const draw = byIssue.get('26140');
  for (const [fh, bh] of [[2, 0], [1, 1], [1, 0], [0, 1], [0, 0]]) {
    const result = evaluate(ticketWith(draw, fh, bh), draw);
    assert.equal(result.won, false, `${fh}+${bh} 不应中奖`);
    assert.equal(result.amount, 0);
  }
});

test('2019 版奖级判定（历史期次自动套用旧规则）', () => {
  const draw = byIssue.get('26013');
  const cases = [
    [5, 0, 3, '三等奖', 10000],
    [4, 2, 4, '四等奖', 3000],
    [4, 1, 5, '五等奖', 300],
    [3, 2, 6, '六等奖', 200],
    [4, 0, 7, '七等奖', 100],
    [3, 1, 8, '八等奖', 15],
    [2, 2, 8, '八等奖', 15],
    [3, 0, 9, '九等奖', 5],
    [0, 2, 9, '九等奖', 5],
  ];
  for (const [fh, bh, level, name, amount] of cases) {
    const result = evaluate(ticketWith(draw, fh, bh), draw);
    assert.equal(result.level, level, `${fh}+${bh} 应为 ${name}`);
    assert.equal(result.baseAmount, amount);
  }
});

test('2007 版奖级判定：三等奖为浮动奖，四/五等奖 200/10', () => {
  const draw = byIssue.get('19018');
  assert.equal(evaluate(ticketWith(draw, 4, 2), draw).baseAmount, 200);
  assert.equal(evaluate(ticketWith(draw, 4, 1), draw).baseAmount, 10);
  assert.equal(evaluate(ticketWith(draw, 3, 2), draw).baseAmount, 5);
  const third = evaluate(ticketWith(draw, 5, 0), draw);
  assert.equal(third.name, '三等奖');
  assert.equal(third.floating, true);
  assert.equal(third.baseAmount, draw.pl.find((r) => r[0] === '三等奖')[1]);
});

test('追加投注：浮动奖按 80% 计付，固定奖不追加（2019/2026 版）', () => {
  const draw = byIssue.get('26140');
  const first = evaluate(ticketWith(draw, 5, 2), draw, { append: true });
  const baseFirst = draw.pl.find((r) => r[0] === '一等奖')[1];
  const appendFirst = draw.pl.find((r) => r[0] === '一等奖(追加)')[1];
  assert.equal(first.baseAmount, baseFirst);
  assert.equal(first.appendAmount, appendFirst);
  assert.equal(first.perTicket, baseFirst + appendFirst);

  const fixed = evaluate(ticketWith(draw, 4, 1), draw, { append: true });
  assert.equal(fixed.appendAmount, 0);
  assert.equal(fixed.perTicket, 300);
});

test('2007 版追加：浮动奖 60%、四/五等奖 50%、六等奖不追加', () => {
  const draw = byIssue.get('19018');
  const fourth = evaluate(ticketWith(draw, 4, 2), draw, { append: true });
  assert.equal(fourth.baseAmount, 200);
  assert.equal(fourth.appendAmount, 100);

  const sixth = evaluate(ticketWith(draw, 3, 2), draw, { append: true });
  assert.equal(sixth.appendAmount, 0);
});

test('倍数与金额换算', () => {
  const draw = byIssue.get('26140');
  const result = evaluate(ticketWith(draw, 3, 1), draw, { multiple: 5 });
  assert.equal(result.perTicket, 15);
  assert.equal(result.amount, 75);
});

test('固定奖期望回报在合理区间（约 0.55 元/2 元）', () => {
  const ev = fixedExpectedValue(RULESETS.v2026, false);
  assert.ok(ev > 0.5 && ev < 0.62, `固定奖期望 ${ev}`);
  const evHigh = fixedExpectedValue(RULESETS.v2026, true);
  assert.ok(evHigh > ev);
});

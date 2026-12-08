import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { computeStats, statsContext, sumDistribution, profile } from '../server/stats.mjs';

const seed = JSON.parse(await readFile(path.join(process.cwd(), 'data', 'seed.json'), 'utf8'));

test('和值理论分布归一化且均值为 90', () => {
  const dist = sumDistribution(35, 5);
  const total = dist.reduce((s, [, p]) => s + p, 0);
  assert.ok(Math.abs(total - 1) < 1e-12);
  const mean = dist.reduce((s, [v, p]) => s + v * p, 0);
  assert.ok(Math.abs(mean - 90) < 1e-9);
});

test('后区和值理论分布均值为 13', () => {
  const dist = sumDistribution(12, 2);
  const mean = dist.reduce((s, [v, p]) => s + v * p, 0);
  assert.ok(Math.abs(mean - 13) < 1e-9);
});

test('号码形态解析', () => {
  const p = profile([3, 12, 18, 27, 35], [4, 9]);
  assert.equal(p.sum, 95);
  assert.equal(p.span, 32);
  assert.equal(p.odd, 3);
  assert.equal(p.big, 3);
  assert.deepEqual(p.zone, [2, 1, 2]);
  assert.equal(p.consecutive, 0);
  assert.equal(p.backSum, 13);
  const q = profile([1, 2, 3, 34, 35], [1, 2]);
  assert.equal(q.consecutive, 3);
});

test('统计窗口：频率合计与理论频率一致', () => {
  const stats = computeStats(seed, 100);
  assert.equal(stats.window, 100);
  assert.equal(stats.front.numbers.length, 35);
  assert.equal(stats.back.numbers.length, 12);
  const frontTotal = stats.front.numbers.reduce((s, r) => s + r.count, 0);
  assert.equal(frontTotal, 500);
  const backTotal = stats.back.numbers.reduce((s, r) => s + r.count, 0);
  assert.equal(backTotal, 200);
  for (const row of stats.front.numbers) {
    assert.ok(Math.abs(row.theoryRate - 5 / 35) < 1e-12);
    assert.ok(row.omission >= 0);
  }
});

test('遗漏值：最新一期出现的号码遗漏为 0', () => {
  const stats = computeStats(seed, 30);
  const latest = seed[seed.length - 1];
  for (const n of latest.f) {
    const row = stats.front.numbers.find((r) => r.n === n);
    assert.equal(row.omission, 0, `号码 ${n} 应遗漏 0 期`);
  }
});

test('形态分布：奇偶/大小各 6 档、合计等于窗口期数', () => {
  const stats = computeStats(seed, 200);
  assert.equal(stats.odd.rows.length, 6);
  assert.equal(stats.big.rows.length, 6);
  const oddTotal = stats.odd.rows.reduce((s, r) => s + r.count, 0);
  assert.equal(oddTotal, 200);
  const theoryTotal = stats.odd.rows.reduce((s, r) => s + r.theory, 0);
  assert.ok(Math.abs(theoryTotal - 1) < 1e-12);
  assert.equal(stats.repeat.rows.length, 6);
});

test('统计上下文供生成器使用', () => {
  const ctx = statsContext(seed, 50);
  assert.equal(ctx.window, 50);
  assert.equal(ctx.front.length, 35);
  assert.ok(ctx.last.i);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { generate, validateFilters, combinationCount, ticketCost, STRATEGIES } from '../server/generate.mjs';
import { statsContext } from '../server/stats.mjs';

const seed = JSON.parse(await readFile(path.join(process.cwd(), 'data', 'seed.json'), 'utf8'));
const ctx = statsContext(seed, 100);

function assertValidTicket(t) {
  assert.equal(t.front.length, 5);
  assert.equal(new Set(t.front).size, 5);
  assert.equal(t.back.length, 2);
  assert.equal(new Set(t.back).size, 2);
  assert.ok(t.front.every((n) => n >= 1 && n <= 35));
  assert.ok(t.back.every((n) => n >= 1 && n <= 12));
}

test('每个策略都能生成合法且互不重复的号码', () => {
  for (const s of STRATEGIES) {
    const result = generate({ ctx, strategy: s.key, count: 5, seed: 42 });
    assert.equal(result.tickets.length, 5, `${s.name} 未生成 5 注`);
    const keys = new Set();
    for (const t of result.tickets) {
      assertValidTicket(t);
      const key = `${t.front.join()}|${t.back.join()}`;
      assert.ok(!keys.has(key), `${s.name} 出现重复号码`);
      keys.add(key);
      assert.ok(Array.isArray(t.reasons) && t.reasons.length > 0);
      assert.ok(t.profile);
    }
  }
});

test('相同 seed 生成结果可复现', () => {
  const a = generate({ ctx, strategy: 'hot', count: 3, seed: 7 });
  const b = generate({ ctx, strategy: 'hot', count: 3, seed: 7 });
  assert.deepEqual(a.tickets.map((t) => t.front), b.tickets.map((t) => t.front));
});

test('排除与必含约束被严格遵守', () => {
  const result = generate({
    ctx,
    strategy: 'custom',
    count: 8,
    filters: { excludeFront: [1, 2, 3, 4, 5], mustFront: [35], excludeBack: [1], mustBack: [12] },
    seed: 99,
  });
  assert.equal(result.tickets.length, 8);
  for (const t of result.tickets) {
    assert.ok(!t.front.some((n) => [1, 2, 3, 4, 5].includes(n)));
    assert.ok(t.front.includes(35));
    assert.ok(!t.back.includes(1));
    assert.ok(t.back.includes(12));
  }
});

test('和值 / 奇偶 / 连号约束生效', () => {
  const result = generate({
    ctx,
    strategy: 'custom',
    count: 10,
    filters: { sumMin: 80, sumMax: 100, oddMin: 2, oddMax: 3, maxConsecutive: 0 },
    seed: 1234,
  });
  assert.ok(result.tickets.length >= 8);
  for (const t of result.tickets) {
    assert.ok(t.profile.sum >= 80 && t.profile.sum <= 100, `和值 ${t.profile.sum}`);
    assert.ok(t.profile.odd >= 2 && t.profile.odd <= 3);
    assert.equal(t.profile.consecutive, 0);
  }
});

test('避开上期：与上期重号不超过 1 个', () => {
  const result = generate({ ctx, strategy: 'avoidLast', count: 6, seed: 5 });
  const lastFront = new Set(ctx.last.f);
  for (const t of result.tickets) {
    const repeat = t.front.filter((n) => lastFront.has(n)).length;
    assert.ok(repeat <= 1, `重号 ${repeat} 个`);
  }
});

test('成本计算：单注 2 元、追加 3 元、倍数相乘', () => {
  const base = generate({ ctx, strategy: 'random', count: 3, seed: 1 });
  assert.equal(base.totalCost, 6);
  const appended = generate({ ctx, strategy: 'random', count: 3, append: true, multiple: 2, seed: 1 });
  assert.equal(appended.totalCost, 3 * 3 * 2);
  assert.equal(appended.unitCost, 6);
});

test('复式注数：前区 6 个 + 后区 3 个 = 6×3 = 18 注', () => {
  const combo = combinationCount({
    frontTuo: [1, 2, 3, 4, 5, 6],
    backTuo: [1, 2, 3],
  });
  assert.equal(combo.valid, true);
  assert.equal(combo.count, 18);
  const cost = ticketCost({ count: combo.count });
  assert.equal(cost.total, 36);
});

test('胆拖注数：前区 2 胆 + 5 拖 = C(5,3) = 10 注', () => {
  const combo = combinationCount({
    frontDan: [1, 2],
    frontTuo: [3, 4, 5, 6, 7],
    backTuo: [1, 2],
  });
  assert.equal(combo.valid, true);
  assert.equal(combo.count, 10);
});

test('胆拖非法组合被拒绝', () => {
  const bad = combinationCount({ frontDan: [1, 2, 3], frontTuo: [4, 5], backTuo: [1, 2] });
  assert.equal(bad.valid, false);
  assert.ok(bad.problems.length > 0);

  const overlap = combinationCount({ frontDan: [1], frontTuo: [1, 2, 3, 4, 5], backTuo: [1, 2] });
  assert.equal(overlap.valid, false);
});

test('非法筛选条件被明确拒绝，不空跑', () => {
  assert.equal(validateFilters({}).ok, true);
  assert.equal(validateFilters({ sumMin: 80, sumMax: 100 }).ok, true);

  const cases = [
    [{ excludeFront: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31] }, /剩余不足 5 个/],
    [{ mustFront: [1], excludeFront: [1] }, /同时排除和必含/],
    [{ sumMin: 100, sumMax: 80 }, /下限不能大于上限/],
    [{ oddMax: 9 }, /0–5/],
    [{ sumMin: 1.5 }, /整数/],
    [{ excludeBack: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] }, /剩余不足 2 个/],
    [{ mustBack: [1, 2, 3] }, /最多 2 个/],
  ];
  for (const [filters, pattern] of cases) {
    const checked = validateFilters(filters);
    assert.equal(checked.ok, false, JSON.stringify(filters));
    assert.ok(checked.problems.some((p) => pattern.test(p)), `${JSON.stringify(filters)} -> ${checked.problems}`);
  }

  const result = generate({ ctx, strategy: 'custom', count: 3, filters: { sumMin: 120, sumMax: 10 } });
  assert.equal(result.count, 0);
  assert.equal(result.tickets.length, 0);
  assert.ok(result.problems.length > 0);
  assert.equal(result.attempts, 0, '非法条件不应空跑尝试');
});

test('条件无法满足时返回短少提示而不崩', () => {
  const result = generate({
    ctx,
    strategy: 'custom',
    count: 5,
    filters: { sumMin: 165, sumMax: 165, oddMin: 5, oddMax: 5, maxConsecutive: 4 },
    seed: 3,
  });
  assert.ok(result.count <= 5);
  assert.equal(result.count + result.shortfall, 5);
});

test('单张金额上限告警', () => {
  const cost = ticketCost({ count: 10001 });
  assert.equal(cost.total, 20002);
  assert.ok(cost.warnings.some((w) => w.includes('20000')));
  const big = ticketCost({ count: 15000, append: true });
  assert.ok(big.warnings.some((w) => w.includes('30000')));
});

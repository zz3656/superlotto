import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { predictIssue, baselineTickets, seedFromIssue, scoreNumber, MODEL } from '../server/predict.mjs';
import { statsContext, profile } from '../server/stats.mjs';

const seed = JSON.parse(await readFile(path.join(process.cwd(), 'data', 'seed.json'), 'utf8'));
const ctx = statsContext(seed, 100);

test('同一期号永远得到同一注（可复现）', () => {
  const a = predictIssue({ issue: '26141', ctx });
  const b = predictIssue({ issue: '26141', ctx });
  assert.deepEqual(a.front, b.front);
  assert.deepEqual(a.back, b.back);
  assert.equal(a.model, MODEL);
});

test('不同期号给出不同号码', () => {
  const a = predictIssue({ issue: '26141', ctx });
  const b = predictIssue({ issue: '26142', ctx });
  assert.notDeepEqual([a.front, a.back], [b.front, b.back]);
  assert.notEqual(seedFromIssue('26141'), seedFromIssue('26142'));
});

test('预测号码合法且满足形态约束', () => {
  for (const issue of ['26141', '26142', '26143', '26144', '26145']) {
    const p = predictIssue({ issue, ctx });
    assert.equal(p.front.length, 5);
    assert.equal(new Set(p.front).size, 5);
    assert.equal(p.back.length, 2);
    assert.equal(new Set(p.back).size, 2);
    assert.ok(p.front.every((n) => n >= 1 && n <= 35));
    assert.ok(p.back.every((n) => n >= 1 && n <= 12));
    assert.ok(p.front.every((n, i) => i === 0 || p.front[i - 1] < n), '前区应升序');

    const prof = profile(p.front, p.back);
    assert.ok(prof.sum >= 65 && prof.sum <= 125, `和值 ${prof.sum}`);
    assert.ok(prof.odd >= 2 && prof.odd <= 3, `奇数 ${prof.odd}`);
    assert.ok(prof.big >= 2 && prof.big <= 3, `大号 ${prof.big}`);
    assert.ok(prof.consecutive <= 1, `连号 ${prof.consecutive}`);
  }
});

test('评分函数：遗漏越久、近期越热，分数越高', () => {
  const cool = scoreNumber({ omission: 1, avgGap: 10, count: 2 }, 100);
  const overdue = scoreNumber({ omission: 25, avgGap: 10, count: 2 }, 100);
  const hot = scoreNumber({ omission: 1, avgGap: 10, count: 20 }, 100);
  assert.ok(overdue > cool);
  assert.ok(hot > cool);
});

test('随机基线：数量正确、合法、可复现', () => {
  const a = baselineTickets({ issue: '26141', count: 20 });
  const b = baselineTickets({ issue: '26141', count: 20 });
  assert.equal(a.length, 20);
  assert.deepEqual(a, b, '同期的基线必须稳定，否则对照不成立');
  for (const t of a) {
    assert.equal(new Set(t.front).size, 5);
    assert.equal(new Set(t.back).size, 2);
    assert.ok(t.front.every((n) => n >= 1 && n <= 35));
    assert.ok(t.back.every((n) => n >= 1 && n <= 12));
  }
  const c = baselineTickets({ issue: '26142', count: 20 });
  assert.notDeepEqual(a[0], c[0]);
});

test('预测不会用到未来数据（ctx 只取到最新一期）', () => {
  const p = predictIssue({ issue: '26141', ctx });
  assert.equal(p.basedOn.draws, seed[seed.length - 1].i);
  assert.equal(p.basedOn.window, 100);
});

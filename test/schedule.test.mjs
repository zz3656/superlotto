import test from 'node:test';
import assert from 'node:assert/strict';

import { cstNow, ymd, lastDrawMoment, nextDrawMoment, syncPlan } from '../server/schedule.mjs';

// 统一用「已偏移到东八区」的 Date 表述北京时间
const cst = (y, m, d, hh = 0, mm = 0) => new Date(Date.UTC(y, m - 1, d, hh, mm));

test('cstNow 把系统时间偏移到东八区', () => {
  const clock = Date.UTC(2026, 11, 9, 13, 25); // UTC 13:25 = 北京 21:25
  assert.equal(ymd(cstNow(clock)), '2026-12-09');
  assert.equal(cstNow(clock).getUTCHours(), 21);
});

test('lastDrawMoment：开奖日到点后返回当天，未到点返回上一个开奖日', () => {
  // 2026-12-09 周三
  assert.equal(ymd(lastDrawMoment(cst(2026, 12, 9, 21, 25))), '2026-12-09');
  assert.equal(ymd(lastDrawMoment(cst(2026, 12, 9, 23, 50))), '2026-12-09');
  // 周三 21:24 还没到点 → 回到周一 12-07
  assert.equal(ymd(lastDrawMoment(cst(2026, 12, 9, 21, 24))), '2026-12-07');
  // 周四 10:00 → 仍是周三
  assert.equal(ymd(lastDrawMoment(cst(2026, 12, 10, 10, 0))), '2026-12-09');
});

test('nextDrawMoment：跨过开奖日与周次', () => {
  // 周三开奖后 → 周六
  assert.equal(ymd(nextDrawMoment(cst(2026, 12, 9, 21, 30))), '2026-12-12');
  // 周三开奖前 → 当天
  assert.equal(ymd(nextDrawMoment(cst(2026, 12, 9, 21, 0))), '2026-12-09');
  // 周六开奖后 → 下周一
  assert.equal(ymd(nextDrawMoment(cst(2026, 12, 12, 22, 0))), '2026-12-14');
});

test('开奖窗口内且没拿到结果 → 快速轮询', () => {
  const plan = syncPlan({
    now: cst(2026, 12, 9, 21, 30),
    latestDrawDate: '2026-12-07',
  });
  assert.equal(plan.mode, 'fast');
  assert.equal(plan.intervalMs, 60000);
  assert.match(plan.reason, /2026-12-09/);
  assert.equal(plan.drawMoment, '2026-12-09');
  assert.equal(plan.sinceDrawMin, 5);
});

test('已经拿到当期结果 → 立刻回到慢速', () => {
  const plan = syncPlan({
    now: cst(2026, 12, 9, 21, 31),
    latestDrawDate: '2026-12-09',
  });
  assert.equal(plan.mode, 'slow');
  assert.equal(plan.intervalMs, 30 * 60 * 1000);
});

test('开奖前不动，开奖窗口过后转慢速', () => {
  const before = syncPlan({ now: cst(2026, 12, 9, 20, 0), latestDrawDate: '2026-12-07' });
  assert.equal(before.mode, 'slow');

  // 23:00 已超过 waitMinutes=50 的窗口，不再每分钟打接口
  const late = syncPlan({ now: cst(2026, 12, 9, 23, 0), latestDrawDate: '2026-12-07', waitMinutes: 50 });
  assert.equal(late.mode, 'slow');
  assert.match(late.reason, /尚未公布/);
});

test('自定义节拍与窗口参数生效', () => {
  const plan = syncPlan({
    now: cst(2026, 12, 9, 21, 40),
    latestDrawDate: '2026-12-07',
    waitMinutes: 5,
    fastMs: 15000,
    slowMs: 10 * 60 * 1000,
  });
  assert.equal(plan.mode, 'slow', '15 分钟已超出 5 分钟窗口');

  const fast = syncPlan({
    now: cst(2026, 12, 9, 21, 30),
    latestDrawDate: '2026-12-07',
    waitMinutes: 50,
    fastMs: 15000,
  });
  assert.equal(fast.mode, 'fast');
  assert.equal(fast.intervalMs, 15000);
});

test('一期都没同步过时，开奖后也会进入快速轮询', () => {
  const plan = syncPlan({ now: cst(2026, 12, 9, 21, 27), latestDrawDate: null });
  assert.equal(plan.mode, 'fast');
});

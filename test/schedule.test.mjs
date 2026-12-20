import test from 'node:test';
import assert from 'node:assert/strict';

import { cstNow, ymd, lastDrawMoment, nextDrawMoment, dailySyncPlan, nextDailySync, nextDrawInfo } from '../server/schedule.mjs';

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

test('自动同步：每天 00:00 一次，不再按开奖窗口频繁轮询', () => {
  const plan = dailySyncPlan({ now: cst(2026, 12, 9, 21, 30) });
  assert.equal(plan.mode, 'daily');
  assert.equal(plan.dailyAt, '00:00');
  assert.equal(plan.reason, '每天 00:00 自动同步');
  assert.equal(ymd(plan.next), '2026-12-10');
  assert.equal(plan.next.getUTCHours(), 0);
  assert.equal(plan.delayMs, (2 * 60 + 30) * 60 * 1000);
});

test('自动同步：刚过 00:00 后安排到第二天；正好 00:00 时也排到第二天', () => {
  const afterMidnight = dailySyncPlan({ now: cst(2026, 12, 10, 0, 1) });
  assert.equal(ymd(afterMidnight.next), '2026-12-11');
  assert.equal(afterMidnight.delayMs, (24 * 60 - 1) * 60 * 1000);
  const atMidnight = dailySyncPlan({ now: cst(2026, 12, 10, 0, 0) });
  assert.equal(ymd(atMidnight.next), '2026-12-11');
  assert.equal(atMidnight.delayMs, 24 * 60 * 60 * 1000);
});

test('自动同步：可配置每日时刻（测试注入）', () => {
  const plan = dailySyncPlan({ now: cst(2026, 12, 9, 21, 30), hour: 6, minute: 30 });
  assert.equal(plan.dailyAt, '06:30');
  assert.equal(ymd(plan.next), '2026-12-10');
  assert.equal(plan.next.getUTCHours(), 6);
  assert.equal(plan.next.getUTCMinutes(), 30);
  const next = nextDailySync(cst(2026, 12, 9, 21, 30));
  assert.equal(ymd(next), '2026-12-10');
});

test('下一期信息：开奖前、开奖等待中、开奖同步后', () => {
  const latestMon = { i: '26141', d: '2026-12-07' };
  // 周三 20:00：还没到停售/开奖，下一期就是当天 26142
  const before = nextDrawInfo({ now: cst(2026, 12, 9, 20, 0), latest: latestMon });
  assert.equal(before.issue, '26142');
  assert.equal(before.date, '2026-12-09');
  assert.equal(before.weekday, '周三');
  assert.equal(before.saleOpen, true);
  assert.equal(before.pending, false);

  // 周三 21:10：已停售但未开奖
  const closed = nextDrawInfo({ now: cst(2026, 12, 9, 21, 10), latest: latestMon });
  assert.equal(closed.issue, '26142');
  assert.equal(closed.date, '2026-12-09');
  assert.equal(closed.saleOpen, false);

  // 周三 21:30：已过开奖时间但官方结果还没入库，应显示正在等待的 26142，而不是把 26142 挂到周六
  const waiting = nextDrawInfo({ now: cst(2026, 12, 9, 21, 30), latest: latestMon });
  assert.equal(waiting.issue, '26142');
  assert.equal(waiting.date, '2026-12-09');
  assert.equal(waiting.pending, true);
  assert.equal(waiting.saleOpen, false);
  assert.ok(waiting.minutesUntilDraw <= 0);

  // 结果入库后：下一期才推进到周六 26143
  const synced = nextDrawInfo({
    now: cst(2026, 12, 9, 22, 0),
    latest: { i: '26142', d: '2026-12-09' },
  });
  assert.equal(synced.issue, '26143');
  assert.equal(synced.date, '2026-12-12');
  assert.equal(synced.pending, false);
});

test('下一期信息：跨年重新从 001 编号', () => {
  const info = nextDrawInfo({
    now: cst(2026, 12, 31, 10, 0),
    latest: { i: '26152', d: '2026-12-30' },
  });
  assert.equal(info.date, '2027-01-02');
  assert.equal(info.issue, '27001');
});

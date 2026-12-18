import test from 'node:test';
import assert from 'node:assert/strict';

import { cstNow, ymd, lastDrawMoment, nextDrawMoment, syncPlan, nextDrawInfo } from '../server/schedule.mjs';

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

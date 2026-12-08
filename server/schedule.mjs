// 同步节拍：开奖日 21:25 之后进入「等结果」快速轮询窗口，其余时间慢速兜底。
// 时间一律按「已偏移到东八区」的 Date 处理（用 UTC 取值即得北京时间）。

export const DRAW_WEEKDAYS = [1, 3, 6]; // 周一、周三、周六
export const DRAW_HOUR = 21;
export const DRAW_MINUTE = 25;

export function cstNow(clock = Date.now()) {
  return new Date(clock + 8 * 3600 * 1000);
}

export function ymd(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

/** 最近一个「已经到点」的开奖时刻；没有则返回 null */
export function lastDrawMoment(now = cstNow()) {
  for (let offset = 0; offset < 8; offset += 1) {
    const day = new Date(now.getTime() - offset * 86400000);
    if (!DRAW_WEEKDAYS.includes(day.getUTCDay())) continue;
    const at = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), DRAW_HOUR, DRAW_MINUTE);
    if (offset === 0 && at > now.getTime()) continue; // 今天还没到开奖时间
    return new Date(at);
  }
  return null;
}

/** 下一个开奖时刻（严格晚于 now） */
export function nextDrawMoment(now = cstNow()) {
  for (let offset = 0; offset < 8; offset += 1) {
    const day = new Date(now.getTime() + offset * 86400000);
    if (!DRAW_WEEKDAYS.includes(day.getUTCDay())) continue;
    const at = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), DRAW_HOUR, DRAW_MINUTE);
    if (at > now.getTime()) return new Date(at);
  }
  return null;
}

/**
 * 算出下一次该隔多久去同步。
 * - 开奖后 waitMinutes 之内还没拿到这期结果 → 快速轮询（默认 60 秒一次）
 * - 其余时间 → 慢速兜底（默认 30 分钟一次）
 */
export function syncPlan({
  now = cstNow(),
  latestDrawDate = null,
  waitMinutes = 50,
  fastMs = 60 * 1000,
  slowMs = 30 * 60 * 1000,
} = {}) {
  const moment = lastDrawMoment(now);
  if (!moment) return { mode: 'slow', intervalMs: slowMs, reason: '非开奖周期' };

  const momentDate = ymd(moment);
  const hasResult = Boolean(latestDrawDate && latestDrawDate >= momentDate);
  const sinceMin = (now.getTime() - moment.getTime()) / 60000;

  if (!hasResult && sinceMin <= waitMinutes) {
    return {
      mode: 'fast',
      intervalMs: fastMs,
      reason: `等待 ${momentDate} 期开奖结果`,
      drawMoment: momentDate,
      sinceDrawMin: Math.max(0, Math.round(sinceMin)),
    };
  }
  if (!hasResult) {
    return {
      mode: 'slow',
      intervalMs: slowMs,
      reason: `${momentDate} 期结果尚未公布，转慢速轮询`,
      drawMoment: momentDate,
    };
  }
  return { mode: 'slow', intervalMs: slowMs, reason: '已是最新一期', drawMoment: momentDate };
}

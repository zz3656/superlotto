// 同步节拍：开奖日开奖时刻之后进入「等结果」快速轮询窗口，其余时间慢速兜底。
// 时间一律按「已偏移到东八区」的 Date 处理（用 UTC 取值即得北京时间）。
// 彩种相关的开奖日/时刻来自 games.mjs，默认大乐透。

import { GAMES, gameConfig } from './games.mjs';

export const DRAW_WEEKDAYS = GAMES.dlt.drawDays; // 兼容旧引用
export const DRAW_HOUR = GAMES.dlt.drawHour;
export const DRAW_MINUTE = GAMES.dlt.drawMinute;
export const SALE_HOUR = GAMES.dlt.saleHour;
export const SALE_MINUTE = GAMES.dlt.saleMinute;
export const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function cstNow(clock = Date.now()) {
  return new Date(clock + 8 * 3600 * 1000);
}

export function ymd(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

/** 最近一个「已经到点」的开奖时刻；没有则返回 null */
export function lastDrawMoment(now = cstNow(), game = 'dlt') {
  const cfg = gameConfig(game);
  for (let offset = 0; offset < 8; offset += 1) {
    const day = new Date(now.getTime() - offset * 86400000);
    if (!cfg.drawDays.includes(day.getUTCDay())) continue;
    const at = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), cfg.drawHour, cfg.drawMinute);
    if (offset === 0 && at > now.getTime()) continue; // 今天还没到开奖时间
    return new Date(at);
  }
  return null;
}

/** 下一个开奖时刻（严格晚于 now） */
export function nextDrawMoment(now = cstNow(), game = 'dlt') {
  const cfg = gameConfig(game);
  for (let offset = 0; offset < 8; offset += 1) {
    const day = new Date(now.getTime() + offset * 86400000);
    if (!cfg.drawDays.includes(day.getUTCDay())) continue;
    const at = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), cfg.drawHour, cfg.drawMinute);
    if (at > now.getTime()) return new Date(at);
  }
  return null;
}

function issueAfter(latest, drawDate, cfg) {
  if (cfg.issueFormat === 'ssq') {
    const year = drawDate.slice(0, 4);
    if (latest && String(latest.i).length === 7 && String(latest.i).slice(0, 4) === year) {
      return String(Number(latest.i) + 1).padStart(7, '0');
    }
    return `${year}001`;
  }
  const yearOfDraw = Number(drawDate.slice(0, 4)) % 100;
  const latestYear = latest ? Number(String(latest.i).slice(0, 2)) : yearOfDraw;
  if (latest && latestYear === yearOfDraw) {
    return String(Number(latest.i.slice(0, 2))).padStart(2, '0') + String(Number(latest.i.slice(2)) + 1).padStart(3, '0');
  }
  return `${String(yearOfDraw).padStart(2, '0')}001`;
}

/**
 * 下一期待展示的开奖信息。
 * 开奖时间已过但官方结果还没入库时，返回「正在开奖的那一期」（pending: true），
 * 不能跳过当天把它的期号挂到下一个开奖日。
 */
export function nextDrawInfo({ now = cstNow(), latest = null, game = 'dlt' } = {}) {
  const cfg = gameConfig(game);
  const lastMoment = lastDrawMoment(now, game);
  const latestDate = latest?.d ?? null;
  const pendingLast = Boolean(lastMoment && (!latestDate || latestDate < ymd(lastMoment)));
  const moment = pendingLast ? lastMoment : nextDrawMoment(now, game);
  if (!moment) return null;

  const date = ymd(moment);
  const issue = issueAfter(latest, date, cfg);
  const cutoffMs = Date.UTC(moment.getUTCFullYear(), moment.getUTCMonth(), moment.getUTCDate(), cfg.saleHour, cfg.saleMinute);
  const dayStart = (d) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return {
    issue,
    date,
    weekday: WEEKDAYS[moment.getUTCDay()],
    drawAt: `${String(cfg.drawHour).padStart(2, '0')}:${String(cfg.drawMinute).padStart(2, '0')}`,
    saleCutoff: `${String(cfg.saleHour).padStart(2, '0')}:${String(cfg.saleMinute).padStart(2, '0')}`,
    saleOpen: now.getTime() < cutoffMs,
    daysUntil: Math.round((dayStart(moment) - dayStart(now)) / 86400000),
    minutesUntilDraw: Math.round((moment.getTime() - now.getTime()) / 60000),
    pending: pendingLast,
    game: cfg.key,
  };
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
  game = 'dlt',
} = {}) {
  const cfg = gameConfig(game);
  const moment = lastDrawMoment(now, game);
  if (!moment) return { mode: 'slow', intervalMs: slowMs, reason: '非开奖周期', game: cfg.key };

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
      game: cfg.key,
    };
  }
  if (!hasResult) {
    return {
      mode: 'slow',
      intervalMs: slowMs,
      reason: `${momentDate} 期结果尚未公布，转慢速轮询`,
      drawMoment: momentDate,
      game: cfg.key,
    };
  }
  return { mode: 'slow', intervalMs: slowMs, reason: '已是最新一期', drawMoment: momentDate, game: cfg.key };
}

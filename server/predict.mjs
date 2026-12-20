// 预测模型：给每一期产出一注「综合评分」号码，并按期号冻结保存，事后核对。
//
// 说明：彩票每期独立同分布，任何模型都无法改变中奖概率。这里的模型只是把
// 「遗漏回补 + 近期热度」写成可复现的加权抽样，再叠加形态约束，让号码看起来
// 有依据。它的真实价值在于——被记录、被核对、被和随机基线对比。

import { profile } from './stats.mjs';
import { gameConfig } from './games.mjs';
import { mulberry32 } from './generate.mjs';

export const MODEL = 'comprehensive-v1';
export const MODEL_LABEL = '综合评分 v1（遗漏回补 60% + 近期热度 40%，叠加形态约束）';

/** 期号 → 稳定的 32 位种子，保证同一期永远得到同一注 */
export function seedFromIssue(issue, salt = 0) {
  const text = `${MODEL}:${issue}:${salt}`;
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 单个号码的评分：0 表示中性，越大越「该出」 */
export function scoreNumber(row, windowSize, game = 'dlt') {
  const cfg = gameConfig(game);
  const expected = (windowSize * cfg.front.pick) / cfg.front.max;
  const overdue = row.omission / Math.max(1, row.avgGap); // >1 表示超出平均间隔
  const recent = row.count / Math.max(1, expected); // 1 表示达到理论频次
  return 0.6 * Math.min(3, overdue) + 0.4 * Math.min(3, recent);
}

function weightedPick(pool, weightOf, k, rand) {
  const items = pool.map((n) => ({ n, w: Math.max(0.05, weightOf(n)) }));
  const chosen = [];
  for (let i = 0; i < k && items.length; i += 1) {
    const total = items.reduce((s, it) => s + it.w, 0);
    let r = rand() * total;
    let idx = 0;
    for (; idx < items.length; idx += 1) {
      r -= items[idx].w;
      if (r <= 0) break;
    }
    chosen.push(items.splice(Math.min(idx, items.length - 1), 1)[0].n);
  }
  return chosen.sort((a, b) => a - b);
}

function looksReasonable(front, back, cfg) {
  const p = profile(front, back, cfg);
  const t = cfg.predict;
  if (p.sum < t.sumMin || p.sum > t.sumMax) return false;
  if (p.odd < t.oddMin || p.odd > t.oddMax) return false;
  if (p.big < t.bigMin || p.big > t.bigMax) return false;
  if (p.consecutive > t.maxConsecutive) return false;
  if (p.zone.filter((z) => z > 0).length < t.zoneMin) return false;
  if (p.zone.some((z) => z > t.zoneMax)) return false;
  return true;
}

/**
 * 生成某一期的预测号码。
 * @param {{issue: string, ctx: ReturnType<import('./stats.mjs').statsContext>, game?: string}} input
 */
export function predictIssue({ issue, ctx, game = null }) {
  const cfg = gameConfig(game || ctx?.game || 'dlt');
  const rand = mulberry32(seedFromIssue(issue));
  const frontScore = new Map(ctx.front.map((r) => [r.n, scoreNumber(r, ctx.window, cfg)]));
  const backScore = new Map(ctx.back.map((r) => [r.n, scoreNumber(r, ctx.window, cfg)]));

  const frontPool = ctx.front.map((r) => r.n);
  const backPool = ctx.back.map((r) => r.n);
  const frontWeight = (n) => 1 + (frontScore.get(n) ?? 0);
  const backWeight = (n) => 1 + (backScore.get(n) ?? 0);

  let front = [];
  let back = [];
  let attempts = 0;
  for (; attempts < 800; attempts += 1) {
    front = weightedPick(frontPool, frontWeight, cfg.front.pick, rand);
    back = weightedPick(backPool, backWeight, cfg.back.pick, rand);
    if (looksReasonable(front, back, cfg)) break;
  }

  const p = profile(front, back, cfg);
  const rows = new Map(ctx.front.map((r) => [r.n, r]));
  const mean = (ctx.window * cfg.front.pick) / cfg.front.max;
  const reasons = front
    .map((n) => {
      const r = rows.get(n);
      if (!r) return null;
      const overdue = r.omission / Math.max(1, r.avgGap);
      if (overdue >= 1.5) return `${String(n).padStart(2, '0')} 遗漏 ${r.omission} 期（超均值 ${overdue.toFixed(1)} 倍）`;
      if (r.count >= mean * 1.3) return `${String(n).padStart(2, '0')} 近 ${ctx.window} 期出 ${r.count} 次`;
      return null;
    })
    .filter(Boolean)
    .slice(0, 3);

  return {
    issue,
    game: cfg.key,
    model: MODEL,
    front,
    back,
    profile: p,
    reasons,
    basedOn: { window: ctx.window, draws: ctx.last?.i ?? null },
    fellBack: attempts >= 800,
  };
}

/** 随机基线：同期用纯随机生成若干注，用于对照模型是否只是噪声 */
export function baselineTickets({ issue, count = 20, game = 'dlt' }) {
  const cfg = gameConfig(game);
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const rand = mulberry32(seedFromIssue(issue, 1000 + i));
    const pool = Array.from({ length: cfg.front.max }, (_, k) => k + 1);
    const front = [];
    for (let k = 0; k < cfg.front.pick; k += 1) {
      const idx = Math.floor(rand() * pool.length);
      front.push(pool.splice(idx, 1)[0]);
    }
    const backPool = Array.from({ length: cfg.back.max }, (_, k) => k + 1);
    const back = [];
    for (let k = 0; k < cfg.back.pick; k += 1) {
      const idx = Math.floor(rand() * backPool.length);
      back.push(backPool.splice(idx, 1)[0]);
    }
    out.push({ front: front.sort((a, b) => a - b), back: back.sort((a, b) => a - b) });
  }
  return out;
}

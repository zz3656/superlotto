// 选号生成器。所有策略只改变「号码的形态分布」，不改变中奖概率 —— 每注的
// 中奖概率始终是 1/21,425,712，这一点在接口与界面上都必须说清楚。

import { binomialTable, TOTAL_COMBOS } from './rules.mjs';
import { profile } from './stats.mjs';

const C = binomialTable(40, 40);

export const STRATEGIES = [
  { key: 'random', name: '纯随机', desc: '每注等概率，和投注机「机选」完全等价。' },
  { key: 'balanced', name: '均衡形态', desc: '和值、奇偶、大小、区间取历史最常见形态，号码看起来不扎堆。' },
  { key: 'hot', name: '热号优先', desc: '按统计窗口内的出现次数加权，偏向近期出现多的号码。' },
  { key: 'cold', name: '冷号回补', desc: '按出现次数反向加权，偏向近期出现少的号码。' },
  { key: 'omission', name: '遗漏优先', desc: '当前遗漏期数越大权重越高，偏向「久未出现」的号码。' },
  { key: 'avoidLast', name: '避开上期', desc: '尽量不与上期开奖号码重合（最多 1 个）。' },
  { key: 'custom', name: '自定义约束', desc: '只用你设定的条件筛选，权重平均。' },
];

export const DEFAULT_FILTERS = {
  excludeFront: [],
  excludeBack: [],
  mustFront: [],
  mustBack: [],
  sumMin: null,
  sumMax: null,
  oddMin: null,
  oddMax: null,
  bigMin: null,
  bigMax: null,
  maxConsecutive: null,
  maxRepeatLast: null,
  backSumMin: null,
  backSumMax: null,
};

const BALANCED_PRESET = {
  sumMin: 75,
  sumMax: 115,
  oddMin: 2,
  oddMax: 3,
  bigMin: 2,
  bigMax: 3,
  maxConsecutive: 1,
};

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function weightedPick(pool, weightOf, k, rand) {
  const items = pool.map((n) => ({ n, w: Math.max(1e-6, weightOf(n)) }));
  const chosen = [];
  for (let i = 0; i < k && items.length; i += 1) {
    const total = items.reduce((s, it) => s + it.w, 0);
    let r = rand() * total;
    let idx = 0;
    for (; idx < items.length; idx += 1) {
      r -= items[idx].w;
      if (r <= 0) break;
    }
    const pick = items.splice(Math.min(idx, items.length - 1), 1)[0];
    chosen.push(pick.n);
  }
  return chosen.sort((a, b) => a - b);
}

function normalizeFilters(filters = {}, strategy = 'random') {
  const merged = { ...DEFAULT_FILTERS, ...filters };
  if (strategy === 'balanced') {
    for (const [k, v] of Object.entries(BALANCED_PRESET)) {
      if (merged[k] == null) merged[k] = v;
    }
  }
  if (strategy === 'avoidLast' && merged.maxRepeatLast == null) merged.maxRepeatLast = 1;
  const arr = (v) => (Array.isArray(v) ? v.map(Number).filter((n) => Number.isFinite(n)) : []);
  merged.excludeFront = arr(merged.excludeFront);
  merged.excludeBack = arr(merged.excludeBack);
  merged.mustFront = arr(merged.mustFront);
  merged.mustBack = arr(merged.mustBack);
  const num = (v) => (v == null || v === '' ? null : Number(v));
  for (const k of ['sumMin', 'sumMax', 'oddMin', 'oddMax', 'bigMin', 'bigMax', 'maxConsecutive', 'maxRepeatLast', 'backSumMin', 'backSumMax']) {
    merged[k] = num(merged[k]);
  }
  return merged;
}

function validateNormalized(merged) {
  const problems = [];
  const checkList = (label, values, min, max, maxPicks = Infinity) => {
    if (values.some((n) => !Number.isInteger(n) || n < min || n > max)) {
      problems.push(`${label}只能包含 ${min}–${max} 的整数`);
    }
    if (new Set(values).size !== values.length) problems.push(`${label}有重复号码`);
    if (values.length > maxPicks) problems.push(`${label}最多 ${maxPicks} 个`);
  };
  checkList('前区排除号码', merged.excludeFront, 1, 35);
  checkList('前区必含号码', merged.mustFront, 1, 35, 5);
  checkList('后区排除号码', merged.excludeBack, 1, 12);
  checkList('后区必含号码', merged.mustBack, 1, 12, 2);

  const frontConflict = merged.mustFront.filter((n) => merged.excludeFront.includes(n));
  if (frontConflict.length) problems.push(`前区号码不能同时排除和必含：${frontConflict.join(' ')}`);
  const backConflict = merged.mustBack.filter((n) => merged.excludeBack.includes(n));
  if (backConflict.length) problems.push(`后区号码不能同时排除和必含：${backConflict.join(' ')}`);
  if (35 - new Set(merged.excludeFront).size < 5) problems.push('前区排除号码过多，剩余不足 5 个');
  if (12 - new Set(merged.excludeBack).size < 2) problems.push('后区排除号码过多，剩余不足 2 个');

  const ranges = [
    ['sumMin', '前区和值下限', 15, 165],
    ['sumMax', '前区和值上限', 15, 165],
    ['oddMin', '奇数个数下限', 0, 5],
    ['oddMax', '奇数个数上限', 0, 5],
    ['bigMin', '大号个数下限', 0, 5],
    ['bigMax', '大号个数上限', 0, 5],
    ['maxConsecutive', '连号组数上限', 0, 4],
    ['maxRepeatLast', '重号个数上限', 0, 5],
    ['backSumMin', '后区和值下限', 3, 23],
    ['backSumMax', '后区和值上限', 3, 23],
  ];
  for (const [key, label, min, max] of ranges) {
    const value = merged[key];
    if (value == null) continue;
    if (!Number.isFinite(value) || !Number.isInteger(value) || value < min || value > max) {
      problems.push(`${label}需为 ${min}–${max} 的整数`);
    }
  }
  for (const [minKey, maxKey, label] of [
    ['sumMin', 'sumMax', '前区和值'],
    ['oddMin', 'oddMax', '奇数个数'],
    ['bigMin', 'bigMax', '大号个数'],
    ['backSumMin', 'backSumMax', '后区和值'],
  ]) {
    if (merged[minKey] != null && merged[maxKey] != null && merged[minKey] > merged[maxKey]) {
      problems.push(`${label}下限不能大于上限`);
    }
  }
  return problems;
}

export function validateFilters(filters = {}, strategy = 'random') {
  const problems = validateNormalized(normalizeFilters(filters, strategy));
  return { ok: problems.length === 0, problems };
}

function checkTicket(front, back, filters, last) {
  const problems = [];
  const f = new Set(front);
  const b = new Set(back);
  if (front.length !== 5 || f.size !== 5) problems.push('前区需 5 个不重复号码');
  if (back.length !== 2 || b.size !== 2) problems.push('后区需 2 个不重复号码');
  if (front.some((n) => n < 1 || n > 35)) problems.push('前区号码需在 01-35');
  if (back.some((n) => n < 1 || n > 12)) problems.push('后区号码需在 01-12');
  if (filters.excludeFront.some((n) => f.has(n))) problems.push('前区包含被排除的号码');
  if (filters.excludeBack.some((n) => b.has(n))) problems.push('后区包含被排除的号码');
  if (filters.mustFront.some((n) => !f.has(n))) problems.push('前区缺少必含号码');
  if (filters.mustBack.some((n) => !b.has(n))) problems.push('后区缺少必含号码');
  if (problems.length) return { ok: false, problems };

  const p = profile(front, back);
  if (filters.sumMin != null && p.sum < filters.sumMin) problems.push(`和值 ${p.sum} 低于下限 ${filters.sumMin}`);
  if (filters.sumMax != null && p.sum > filters.sumMax) problems.push(`和值 ${p.sum} 高于上限 ${filters.sumMax}`);
  if (filters.oddMin != null && p.odd < filters.oddMin) problems.push(`奇数 ${p.odd} 个少于下限`);
  if (filters.oddMax != null && p.odd > filters.oddMax) problems.push(`奇数 ${p.odd} 个多于上限`);
  if (filters.bigMin != null && p.big < filters.bigMin) problems.push(`大号 ${p.big} 个少于下限`);
  if (filters.bigMax != null && p.big > filters.bigMax) problems.push(`大号 ${p.big} 个多于上限`);
  if (filters.maxConsecutive != null && p.consecutive > filters.maxConsecutive) problems.push(`连号 ${p.consecutive} 组超过上限`);
  if (filters.backSumMin != null && p.backSum < filters.backSumMin) problems.push(`后区和值低于下限`);
  if (filters.backSumMax != null && p.backSum > filters.backSumMax) problems.push(`后区和值高于上限`);
  if (filters.maxRepeatLast != null && last) {
    const prev = new Set(last.f);
    const repeat = front.filter((n) => prev.has(n)).length;
    if (repeat > filters.maxRepeatLast) problems.push(`与上期重号 ${repeat} 个超过上限`);
  }
  return { ok: problems.length === 0, problems, profile: p };
}

function weightFn(strategy, rows, meanCount) {
  const byNumber = new Map(rows.map((r) => [r.n, r]));
  return (n) => {
    const r = byNumber.get(n);
    if (!r) return 1;
    switch (strategy) {
      case 'hot':
        return Math.pow((r.count + 1) / (meanCount + 1), 2.2);
      case 'cold':
        return Math.pow((meanCount + 1) / (r.count + 1), 2.2);
      case 'omission':
        return 1 + r.omission / Math.max(1, r.avgGap);
      default:
        return 1;
    }
  };
}

function reasonFor(strategy, front, ctx, userFilters) {
  const pad = (n) => String(n).padStart(2, '0');
  const parts = [];
  const label = STRATEGIES.find((s) => s.key === strategy)?.name || strategy;

  if (strategy === 'hot' || strategy === 'cold' || strategy === 'omission') {
    const rows = new Map(ctx.front.map((r) => [r.n, r]));
    const notes = front
      .map((n) => {
        const r = rows.get(n);
        if (!r) return null;
        if (strategy === 'hot') return `${pad(n)} 近 ${ctx.window} 期出现 ${r.count} 次`;
        if (strategy === 'cold') return `${pad(n)} 近 ${ctx.window} 期仅 ${r.count} 次`;
        return `${pad(n)} 已遗漏 ${r.omission} 期`;
      })
      .filter(Boolean)
      .slice(0, 3);
    parts.push(`${label}：${notes.join('，')}`);
  } else if (strategy === 'balanced') {
    parts.push('按常见形态筛选：和值 75–115、奇偶 2:3 或 3:2、最多 1 组连号');
  } else if (strategy === 'avoidLast') {
    parts.push('与上期开奖号码最多重合 1 个');
  } else if (strategy === 'custom') {
    parts.push('仅按你设定的条件筛选，号码权重平均');
  } else {
    parts.push('等概率随机，未做任何形态筛选');
  }

  const extra = [];
  if (userFilters.mustFront?.length) extra.push(`必含 ${userFilters.mustFront.map(pad).join(' ')}`);
  if (userFilters.mustBack?.length) extra.push(`后区必含 ${userFilters.mustBack.map(pad).join(' ')}`);
  if (userFilters.excludeFront?.length) extra.push(`前区排除 ${userFilters.excludeFront.length} 个`);
  if (userFilters.excludeBack?.length) extra.push(`后区排除 ${userFilters.excludeBack.length} 个`);
  if (userFilters.sumMin != null || userFilters.sumMax != null) {
    extra.push(`和值 ${userFilters.sumMin ?? '—'}–${userFilters.sumMax ?? '—'}`);
  }
  if (userFilters.oddMin != null || userFilters.oddMax != null) {
    extra.push(`奇数 ${userFilters.oddMin ?? '—'}–${userFilters.oddMax ?? '—'} 个`);
  }
  if (userFilters.maxConsecutive != null) extra.push(`连号 ≤ ${userFilters.maxConsecutive}`);
  if (userFilters.maxRepeatLast != null) extra.push(`与上期重号 ≤ ${userFilters.maxRepeatLast}`);
  if (extra.length && strategy !== 'custom') parts.push(`附加条件：${extra.join('、')}`);
  return parts;
}

/**
 * 生成号码
 * @param {object} opts
 * @param {ReturnType<import('./stats.mjs').statsContext>} opts.ctx
 * @param {string} opts.strategy
 * @param {number} opts.count
 * @param {object} opts.filters
 * @param {boolean} opts.append 是否追加投注
 * @param {number} opts.multiple 倍数
 */
export function generate({ ctx, strategy = 'random', count = 1, filters = {}, append = false, multiple = 1, seed = null }) {
  const rand = seed == null ? Math.random : mulberry32(seed);
  const n = Math.max(1, Math.min(20, Number(count) || 1));
  const mult = Math.max(1, Math.min(99, Number(multiple) || 1));
  const userFilters = normalizeFilters(filters, 'custom');
  const merged = normalizeFilters(filters, strategy);
  const problems = validateNormalized(merged);
  if (problems.length) {
    const unit = 2 + (append ? 1 : 0);
    return {
      strategy,
      strategyName: STRATEGIES.find((s) => s.key === strategy)?.name || strategy,
      count: 0,
      requested: n,
      shortfall: n,
      relaxed: false,
      attempts: 0,
      append: !!append,
      multiple: mult,
      unitCost: unit * mult,
      totalCost: 0,
      tickets: [],
      problems,
      disclaimer: '策略只改变号码的形态分布，不改变中奖概率；每注一等奖概率都是 1/21,425,712。',
    };
  }
  const frontPool = [];
  for (let i = 1; i <= 35; i += 1) if (!merged.excludeFront.includes(i)) frontPool.push(i);
  const backPool = [];
  for (let i = 1; i <= 12; i += 1) if (!merged.excludeBack.includes(i)) backPool.push(i);

  const frontWeight = weightFn(strategy, ctx.front, (ctx.window * 5) / 35);
  const backWeight = weightFn(strategy, ctx.back, (ctx.window * 2) / 12);

  const tickets = [];
  const seen = new Set();
  let attempts = 0;
  let relaxed = false;
  const maxAttempts = 4000;

  while (tickets.length < n && attempts < maxAttempts) {
    attempts += 1;
    if (attempts > maxAttempts * 0.75 && tickets.length < n) {
      // 放宽：只保留硬约束（排除/必含），其余过滤逐步失效
      relaxed = true;
    }
    const activeFilters = relaxed
      ? { ...merged, sumMin: null, sumMax: null, oddMin: null, oddMax: null, bigMin: null, bigMax: null, maxConsecutive: null, maxRepeatLast: null, backSumMin: null, backSumMax: null }
      : merged;

    let front = weightedPick(frontPool, frontWeight, 5, rand);
    const missing = merged.mustFront.filter((m) => !front.includes(m));
    if (missing.length) {
      const keep = front.filter((x) => !merged.mustFront.includes(x)).slice(0, 5 - merged.mustFront.length);
      front = [...new Set([...merged.mustFront, ...keep])].sort((a, b) => a - b);
    }
    let back = weightedPick(backPool, backWeight, 2, rand);
    const missingBack = merged.mustBack.filter((m) => !back.includes(m));
    if (missingBack.length) {
      const keep = back.filter((x) => !merged.mustBack.includes(x)).slice(0, 2 - merged.mustBack.length);
      back = [...new Set([...merged.mustBack, ...keep])].sort((a, b) => a - b);
    }

    const key = `${front.join(',')}|${back.join(',')}`;
    if (seen.has(key)) continue;
    const check = checkTicket(front, back, activeFilters, ctx.last);
    if (!check.ok) continue;
    seen.add(key);
    tickets.push({
      front,
      back,
      profile: check.profile,
      reasons: reasonFor(strategy, front, ctx, userFilters),
    });
  }

  const unit = 2 + (append ? 1 : 0);
  return {
    strategy,
    strategyName: STRATEGIES.find((s) => s.key === strategy)?.name || strategy,
    count: tickets.length,
    requested: n,
    shortfall: Math.max(0, n - tickets.length),
    relaxed,
    attempts,
    append: !!append,
    multiple: mult,
    unitCost: unit * mult,
    totalCost: tickets.length * unit * mult,
    tickets,
    disclaimer: '策略只改变号码的形态分布，不改变中奖概率；每注一等奖概率都是 1/21,425,712。',
  };
}

/* ---------- 复式 / 胆拖 计算器 ---------- */

export function combinationCount({ frontDan = [], frontTuo = [], backDan = [], backTuo = [] }) {
  const d = frontDan.length;
  const t = frontTuo.length;
  const bd = backDan.length;
  const bt = backTuo.length;
  const problems = [];

  if (d > 4) problems.push('前区胆码最多 4 个');
  if (d > 0 && d + t < 6) problems.push('前区胆码 + 拖码需 ≥ 6 个');
  if (d === 0 && t < 5) problems.push('前区号码至少 5 个');
  if (t < 5 - d) problems.push('前区拖码不足');
  if (bd > 1) problems.push('后区胆码最多 1 个');
  if (bd + bt < 2) problems.push('后区号码至少 2 个');
  if (bd === 1 && bt < 2) problems.push('后区胆码拖码需 ≥ 2 个');

  const frontOverlap = frontDan.filter((n) => frontTuo.includes(n));
  if (frontOverlap.length) problems.push('前区胆码与拖码重复');
  const backOverlap = backDan.filter((n) => backTuo.includes(n));
  if (backOverlap.length) problems.push('后区胆码与拖码重复');

  if (problems.length) return { valid: false, problems, count: 0 };

  const frontCombos = C(t, 5 - d);
  const backCombos = C(bt, 2 - bd);
  const count = frontCombos * backCombos;
  return { valid: true, problems: [], count, frontCombos, backCombos };
}

export function ticketCost({ count, append = false, multiple = 1 }) {
  const mult = Math.max(1, Math.min(99, Number(multiple) || 1));
  const unit = 2 + (append ? 1 : 0);
  const total = count * unit * mult;
  const base = count * 2 * mult;
  const appendPart = append ? count * 1 * mult : 0;
  const warnings = [];
  if (base > 20000) warnings.push('单张彩票基本投注金额超过 20000 元上限');
  if (total > 30000) warnings.push('单张彩票基本投注 + 追加投注金额超过 30000 元上限');
  return { unit, multiple: mult, count, base, appendPart, total, warnings };
}

export function singleTicketOdds() {
  return { total: TOTAL_COMBOS, firstPrize: 1 / TOTAL_COMBOS, oneIn: TOTAL_COMBOS };
}

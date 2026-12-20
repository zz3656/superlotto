// 双色球规则引擎：红球 1-33 选 6，蓝球 1-16 选 1，2 元/注，无追加投注。
// 规则来源：中国福利彩票发行管理中心《中国福利彩票双色球游戏规则》（2026-01-29 发布）。
// 固定奖 3000 / 200 / 10 / 5 与官方 2013-2026 历史开奖数据逐期核对一致（见 test/ssq.test.mjs）。
// 2026 版新增「特别规定」：奖池达到 15 亿元起执行，期间固定奖级增设福运奖（3 个红球 = 5 元，
// 蓝球不中）；持续到某期开奖后奖池低于 3 亿元时停止。某期是否执行特别规定以官方该期数据
// 是否公布福运奖为准（draw.fy > 0）。

import { binomialTable } from './rules.mjs';
import { GAMES } from './games.mjs';

const C = binomialTable(40, 40);
const SSQ = GAMES.ssq;

export const TOTAL_COMBOS = C(33, 6) * 16; // C(33,6) * C(16,1) = 17,721,088

const BASE_LEVELS = [
  { level: 1, name: '一等奖', floating: true, conditions: [[6, 1]] },
  { level: 2, name: '二等奖', floating: true, conditions: [[6, 0]] },
  { level: 3, name: '三等奖', conditions: [[5, 1]], fixedLow: 3000 },
  { level: 4, name: '四等奖', conditions: [[5, 0], [4, 1]], fixedLow: 200 },
  { level: 5, name: '五等奖', conditions: [[4, 0], [3, 1]], fixedLow: 10 },
  { level: 6, name: '六等奖', conditions: [[2, 1], [1, 1], [0, 1]], fixedLow: 5 },
];

export const RULESETS = {
  v2013: {
    key: 'v2013',
    label: '既往规则（6 个奖级）',
    effective: '第 2026013 期及以前',
    note: '一等奖 6+1、二等奖 6+0 为浮动奖；三至六等奖固定 3000 / 200 / 10 / 5 元。',
    poolThreshold: null,
    appendFloatingRate: 0,
    levels: BASE_LEVELS,
  },
  v2026: {
    key: 'v2026',
    label: '2026 版规则（6 个奖级 + 特别规定）',
    effective: '第 2026014 期起（2026-02-01 开奖）',
    note: '奖池达到 15 亿元起执行特别规定（奖池低于 3 亿元时停止）：增设福运奖（3 个红球 = 5 元），并调整一等奖奖金分配。',
    poolThreshold: 1_500_000_000,
    appendFloatingRate: 0,
    levels: [...BASE_LEVELS, { level: 7, name: '福运奖', conditions: [[3, 0]], fixedLow: 5, specialOnly: true }],
  },
};

export function rulesForIssue(issue) {
  return Number(issue) >= 2026014 ? RULESETS.v2026 : RULESETS.v2013;
}

export function currentRuleset() {
  return RULESETS.v2026;
}

/** 该期是否处于「特别规定」期间（官方数据公布了福运奖） */
export function isSpecialDraw(draw) {
  return Boolean(draw && Number(draw.fy) > 0);
}

function lookupPrize(draw, names) {
  if (!draw || !Array.isArray(draw.pl)) return null;
  for (const name of names) {
    const hit = draw.pl.find((row) => row[0] === name);
    if (hit && Number.isFinite(hit[1]) && hit[1] > 0) return hit[1];
  }
  return null;
}

/**
 * 判定一注双色球号码的奖级。
 * @param {{front:number[], back:number[]}} ticket front=红球、back=蓝球
 * @param {{i:string,f:number[],b:number[],pl:Array,fy?:number}} draw
 * @param {{multiple?:number, ruleset?:object}} opts
 */
export function evaluate(ticket, draw, opts = {}) {
  const ruleset = opts.ruleset || rulesForIssue(draw.i);
  const multiple = Math.max(1, Math.min(99, Number(opts.multiple) || 1));
  const frontHit = ticket.front.filter((n) => draw.f.includes(n)).length;
  const backHit = ticket.back.filter((n) => draw.b.includes(n)).length;
  const special = isSpecialDraw(draw);

  let matched = null;
  for (const level of ruleset.levels) {
    if (level.specialOnly && !special) continue;
    if (level.conditions.some(([a, b]) => a === frontHit && b === backHit)) {
      matched = level;
      break;
    }
  }

  const base = {
    frontHit,
    backHit,
    matched: [frontHit, backHit],
    append: false,
    multiple,
    ruleset: ruleset.key,
  };

  if (!matched) {
    return {
      ...base,
      won: false,
      level: null,
      name: '未中奖',
      floating: false,
      baseAmount: 0,
      appendAmount: 0,
      perTicket: 0,
      amount: 0,
      special,
    };
  }

  let baseAmount;
  if (matched.floating) {
    // 浮动奖：使用当期官方公布的单注奖金
    baseAmount = lookupPrize(draw, [matched.name]);
  } else {
    baseAmount = matched.fixedLow;
  }
  // 规则核对：一等奖、二等奖单注不超过 500 万元封顶
  if (matched.floating && baseAmount != null && baseAmount > 5_000_000) baseAmount = 5_000_000;

  const perTicket = baseAmount ?? 0;
  return {
    ...base,
    won: true,
    level: matched.level,
    name: matched.name,
    floating: !!matched.floating,
    baseAmount,
    appendAmount: 0,
    perTicket,
    amount: perTicket * multiple,
    special,
  };
}

/** 各奖级中奖组合数与概率（精确组合计数）。任意奖级按基础 6 个奖级计算，不含仅在特别规定期间有效的福运奖 */
export function levelProbabilities(ruleset = currentRuleset()) {
  const total = TOTAL_COMBOS;
  const rows = ruleset.levels.map((level) => {
    let count = 0;
    for (const [a, b] of level.conditions) {
      count +=
        C(SSQ.front.pick, a) *
        C(SSQ.front.max - SSQ.front.pick, SSQ.front.pick - a) *
        C(SSQ.back.pick, b) *
        C(SSQ.back.max - SSQ.back.pick, SSQ.back.pick - b);
    }
    return {
      level: level.level,
      name: level.name,
      conditions: level.conditions,
      specialOnly: !!level.specialOnly,
      count,
      probability: count / total,
      oneIn: count ? total / count : null,
    };
  });
  const baseRows = rows.filter((r) => !r.specialOnly);
  const winCount = baseRows.reduce((s, r) => s + r.count, 0);
  return { total, rows, winCount, winProbability: winCount / total, winOneIn: total / winCount };
}

export function fixedExpectedValue(ruleset = currentRuleset(), includeSpecial = false) {
  const { total, rows } = levelProbabilities(ruleset);
  let ev = 0;
  for (const row of rows) {
    const level = ruleset.levels.find((l) => l.level === row.level);
    if (!level || level.floating) continue;
    if (level.specialOnly && !includeSpecial) continue;
    ev += (row.count / total) * level.fixedLow;
  }
  return ev;
}

export function conditionsText(conditions) {
  return conditions.map(([a, b]) => `${a}+${b}`).join(' / ');
}

/** 开奖页底部「规则与玩法」使用的结构化摘要 */
export function rulesSummary(issue = null) {
  const active = issue ? rulesForIssue(issue) : currentRuleset();
  const prob = levelProbabilities(active);
  return {
    active: active.key,
    activeLabel: active.label,
    effective: active.effective,
    note: active.note,
    poolThreshold: active.poolThreshold,
    appendFloatingRate: 0,
    totalCombos: prob.total,
    winProbability: prob.winProbability,
    winOneIn: prob.winOneIn,
    fixedEv: fixedExpectedValue(active, false),
    fixedEvHigh: fixedExpectedValue(active, true),
    levels: active.levels.map((level) => {
      const p = prob.rows.find((r) => r.level === level.level);
      return {
        level: level.level,
        name: level.name,
        floating: !!level.floating,
        specialOnly: !!level.specialOnly,
        conditions: level.conditions,
        conditionsText: conditionsText(level.conditions),
        fixedLow: level.fixedLow ?? null,
        fixedHigh: null,
        appendFixedRate: 0,
        count: p?.count ?? 0,
        probability: p?.probability ?? 0,
        oneIn: p?.oneIn ?? null,
      };
    }),
    versions: Object.values(RULESETS).map((r) => ({
      key: r.key,
      label: r.label,
      effective: r.effective,
      note: r.note,
      levelCount: r.levels.filter((l) => !l.specialOnly).length,
      poolThreshold: r.poolThreshold,
    })),
  };
}

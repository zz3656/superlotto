// 规则引擎：按开奖期号套用对应的历史规则版本，判定奖级与金额。
// 规则来源：
//   2026 版 — 国家体育总局体育彩票管理中心 2026-01-16 公告（财综〔2025〕51 号），自第 26014 期起执行
//   2019 版 — 2019-02-02 公告，自第 19019 期起执行
//   2007 版 — 上市初期规则（6 个奖级）
// 固定奖金额已用官方历史开奖数据逐期回归校验（见 test/rules.test.mjs）。

export const TOTAL_COMBOS = 324632 * 66; // C(35,5) * C(12,2) = 21,425,712

const RULE_SPANS = [
  { key: 'v2026', from: 26014 },
  { key: 'v2019', from: 19019 },
  { key: 'v2007', from: 7001 },
];

export const RULESETS = {
  v2026: {
    key: 'v2026',
    label: '2026 版规则（7 个奖级）',
    effective: '第 26014 期起（2026-02-02 开奖）',
    note: '9 个奖级合并为 7 个；奖池达 8 亿元时三至七等奖奖金上浮。',
    poolThreshold: 800_000_000,
    appendFloatingRate: 0.8,
    levels: [
      { level: 1, name: '一等奖', floating: true, conditions: [[5, 2]] },
      { level: 2, name: '二等奖', floating: true, conditions: [[5, 1]] },
      { level: 3, name: '三等奖', conditions: [[5, 0], [4, 2]], fixedLow: 5000, fixedHigh: 6666 },
      { level: 4, name: '四等奖', conditions: [[4, 1]], fixedLow: 300, fixedHigh: 380 },
      { level: 5, name: '五等奖', conditions: [[4, 0], [3, 2]], fixedLow: 150, fixedHigh: 200 },
      { level: 6, name: '六等奖', conditions: [[3, 1], [2, 2]], fixedLow: 15, fixedHigh: 18 },
      { level: 7, name: '七等奖', conditions: [[3, 0], [2, 1], [1, 2], [0, 2]], fixedLow: 5, fixedHigh: 7 },
    ],
  },
  v2019: {
    key: 'v2019',
    label: '2019 版规则（9 个奖级）',
    effective: '第 19019 期 — 第 26013 期（2019-02-20 至 2026-01-31）',
    note: '一等奖占浮动奖 78%，二等奖 22%；追加投注只参与浮动奖，按基本投注单注奖金的 80% 计付。',
    poolThreshold: null,
    appendFloatingRate: 0.8,
    levels: [
      { level: 1, name: '一等奖', floating: true, conditions: [[5, 2]] },
      { level: 2, name: '二等奖', floating: true, conditions: [[5, 1]] },
      { level: 3, name: '三等奖', conditions: [[5, 0]], fixedLow: 10000 },
      { level: 4, name: '四等奖', conditions: [[4, 2]], fixedLow: 3000 },
      { level: 5, name: '五等奖', conditions: [[4, 1]], fixedLow: 300 },
      { level: 6, name: '六等奖', conditions: [[3, 2]], fixedLow: 200 },
      { level: 7, name: '七等奖', conditions: [[4, 0]], fixedLow: 100 },
      { level: 8, name: '八等奖', conditions: [[3, 1], [2, 2]], fixedLow: 15 },
      { level: 9, name: '九等奖', conditions: [[3, 0], [2, 1], [1, 2], [0, 2]], fixedLow: 5 },
    ],
  },
  v2007: {
    key: 'v2007',
    label: '2007 版规则（6 个奖级）',
    effective: '第 07001 期 — 第 19018 期（2007-05-30 至 2019-02-18）',
    note: '三、四、五、六等奖结构；追加投注对浮动奖按 60%、对四/五等奖按 50% 计付。',
    poolThreshold: null,
    appendFloatingRate: 0.6,
    levels: [
      { level: 1, name: '一等奖', floating: true, conditions: [[5, 2]] },
      { level: 2, name: '二等奖', floating: true, conditions: [[5, 1]] },
      { level: 3, name: '三等奖', floating: true, conditions: [[5, 0]] },
      { level: 4, name: '四等奖', conditions: [[4, 2]], fixedLow: 200, appendFixedRate: 0.5 },
      { level: 5, name: '五等奖', conditions: [[4, 1]], fixedLow: 10, appendFixedRate: 0.5 },
      { level: 6, name: '六等奖', conditions: [[3, 2], [2, 2], [3, 1], [1, 2], [2, 1], [0, 2]], fixedLow: 5 },
    ],
  },
};

export function rulesForIssue(issue) {
  const n = Number(issue);
  for (const span of RULE_SPANS) {
    if (n >= span.from) return RULESETS[span.key];
  }
  return RULESETS.v2007;
}

export function currentRuleset() {
  return RULESETS.v2026;
}

/** 奖池是否达到该规则版本的高档固定奖门槛 */
export function isHighPool(ruleset, poolBefore) {
  if (!ruleset.poolThreshold) return false;
  return Number(poolBefore) >= ruleset.poolThreshold;
}

function fixedAmount(level, ruleset, high) {
  if (level.floating) return null;
  if (high && level.fixedHigh != null) return level.fixedHigh;
  return level.fixedLow;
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
 * 判定一注号码的奖级。
 * @param {{front:number[], back:number[]}} ticket
 * @param {{f:number[], b:number[], pl:Array, pb:number}} draw 开奖记录
 * @param {{append?:boolean, multiple?:number}} opts
 */
export function evaluate(ticket, draw, opts = {}) {
  const ruleset = opts.ruleset || rulesForIssue(draw.i);
  const append = !!opts.append;
  const multiple = Math.max(1, Math.min(99, Number(opts.multiple) || 1));

  const frontHit = ticket.front.filter((n) => draw.f.includes(n)).length;
  const backHit = ticket.back.filter((n) => draw.b.includes(n)).length;

  let matched = null;
  for (const level of ruleset.levels) {
    if (level.conditions.some(([a, b]) => a === frontHit && b === backHit)) {
      matched = level;
      break;
    }
  }

  const base = {
    frontHit,
    backHit,
    matched: [frontHit, backHit],
    append,
    multiple,
    ruleset: ruleset.key,
  };

  if (!matched) {
    return { ...base, won: false, level: null, name: '未中奖', baseAmount: 0, appendAmount: 0, amount: 0, floating: false };
  }

  const high = isHighPool(ruleset, draw.pb);
  let baseAmount;
  let appendAmount;

  if (matched.floating) {
    // 浮动奖：优先使用当期官方公布的单注奖金（一等奖、二等奖，2007 版还有三等奖）
    const names = [matched.name];
    const appendNames = [`${matched.name}(追加)`];
    const official = lookupPrize(draw, names);
    baseAmount = official;
    const officialAppend = lookupPrize(draw, appendNames);
    appendAmount = officialAppend != null ? officialAppend : official != null ? Math.round(official * ruleset.appendFloatingRate) : null;
  } else {
    baseAmount = fixedAmount(matched, ruleset, high);
    appendAmount = matched.appendFixedRate ? Math.round(baseAmount * matched.appendFixedRate) : 0;
  }

  const perTicket = (baseAmount ?? 0) + (append ? appendAmount ?? 0 : 0);
  return {
    ...base,
    won: true,
    level: matched.level,
    name: matched.name,
    floating: !!matched.floating,
    baseAmount,
    appendAmount: append ? appendAmount : 0,
    perTicket,
    amount: perTicket * multiple,
    highPool: high,
  };
}

/** 各奖级的中奖组合数与概率（精确组合计数，非模拟） */
export function levelProbabilities(ruleset) {
  const C = binomialTable(35, 12);
  const total = C(35, 5) * C(12, 2);
  const rows = ruleset.levels.map((level) => {
    let count = 0;
    for (const [a, b] of level.conditions) {
      count += C(5, a) * C(30, 5 - a) * C(2, b) * C(10, 2 - b);
    }
    return {
      level: level.level,
      name: level.name,
      conditions: level.conditions,
      count,
      probability: count / total,
      oneIn: total / count,
    };
  });
  const winCount = rows.reduce((sum, r) => sum + r.count, 0);
  return {
    total,
    rows,
    winCount,
    winProbability: winCount / total,
    winOneIn: total / winCount,
  };
}

/** 固定奖的期望回报（每注 2 元），不含浮动奖 */
export function fixedExpectedValue(ruleset, high = false) {
  const { rows } = levelProbabilities(ruleset);
  let ev = 0;
  for (const row of rows) {
    const level = ruleset.levels.find((l) => l.level === row.level);
    if (!level || level.floating) continue;
    ev += row.probability * fixedAmount(level, ruleset, high);
  }
  return ev;
}

const _binomialCache = new Map();
export function binomialTable(maxN, maxK) {
  const key = `${maxN}:${maxK}`;
  if (_binomialCache.has(key)) return _binomialCache.get(key);
  const table = new Map();
  const comb = (n, k) => {
    if (k < 0 || k > n) return 0;
    const kk = Math.min(k, n - k);
    const id = `${n}:${kk}`;
    if (table.has(id)) return table.get(id);
    let r = 1;
    for (let i = 1; i <= kk; i += 1) r = (r * (n - kk + i)) / i;
    const out = Math.round(r);
    table.set(id, out);
    return out;
  };
  _binomialCache.set(key, comb);
  return comb;
}

export function conditionsText(conditions) {
  return conditions.map(([a, b]) => `${a}+${b}`).join(' / ');
}

/** 规则版本的结构化摘要，供前端渲染开奖页底部的规则与玩法 */
export function rulesSummary(issue = null) {
  const active = issue ? rulesForIssue(issue) : currentRuleset();
  const prob = levelProbabilities(active);
  return {
    active: active.key,
    activeLabel: active.label,
    effective: active.effective,
    note: active.note,
    poolThreshold: active.poolThreshold,
    appendFloatingRate: active.appendFloatingRate,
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
        conditions: level.conditions,
        conditionsText: conditionsText(level.conditions),
        fixedLow: level.fixedLow ?? null,
        fixedHigh: level.fixedHigh ?? null,
        appendFixedRate: level.appendFixedRate ?? 0,
        count: p.count,
        probability: p.probability,
        oneIn: p.oneIn,
      };
    }),
    versions: Object.values(RULESETS).map((r) => ({
      key: r.key,
      label: r.label,
      effective: r.effective,
      note: r.note,
      levelCount: r.levels.length,
      poolThreshold: r.poolThreshold,
    })),
  };
}

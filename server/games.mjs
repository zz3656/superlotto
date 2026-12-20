// 彩种配置：把原先写死的大乐透参数（35 选 5 + 12 选 2、追加、8 亿档、21:25）抽出来，
// 供规则 / 统计 / 选号 / 预测 / 同步 / 页面共用。菜单顺序以双色球在前；
// 未带 game 的旧 API 仍兼容为大乐透，界面默认彩种由前端选择（双色球）。

export const GAME_KEYS = ['ssq', 'dlt'];

export const GAMES = {
  dlt: {
    key: 'dlt',
    name: '超级大乐透',
    short: '大乐透',
    front: {
      name: '前区',
      max: 35,
      pick: 5,
      bigThreshold: 18, // 大号：18-35（18 个），小号：01-17（17 个）
      zoneEdges: [12, 24], // 三区：1-12 / 13-24 / 25-35
      zoneLabels: '1-12 : 13-24 : 25-35',
    },
    back: { name: '后区', max: 12, pick: 2 },
    append: true,
    unitPrice: 2,
    appendPrice: 1,
    multipleRange: [2, 99],
    maxPerTicket: 20000,
    maxPerTicketWithAppend: 30000,
    drawDays: [1, 3, 6], // 周一、三、六
    drawHour: 21,
    drawMinute: 25,
    saleHour: 21,
    saleMinute: 0,
    drawText: '每周一、三、六 21:25 开奖，当日 21:00 停售',
    claimWindowDays: 60,
    issueFormat: 'dlt', // 5 位 YYNNN
    balanced: { sumMin: 75, sumMax: 115, oddMin: 2, oddMax: 3, bigMin: 2, bigMax: 3, maxConsecutive: 1 },
    predict: { sumMin: 65, sumMax: 125, oddMin: 2, oddMax: 3, bigMin: 2, bigMax: 3, maxConsecutive: 1, zoneMin: 2, zoneMax: 3 },
    seedFiles: ['seed/draws.json', 'data/seed.json'],
  },
  ssq: {
    key: 'ssq',
    name: '双色球',
    short: '双色球',
    front: {
      name: '红球',
      max: 33,
      pick: 6,
      bigThreshold: 17, // 大号：17-33（17 个），小号：01-16（16 个）
      zoneEdges: [11, 22], // 三区：1-11 / 12-22 / 23-33
      zoneLabels: '1-11 : 12-22 : 23-33',
    },
    back: { name: '蓝球', max: 16, pick: 1 },
    append: false,
    unitPrice: 2,
    appendPrice: 0,
    multipleRange: [2, 99],
    maxPerTicket: 20000,
    maxPerTicketWithAppend: 20000,
    drawDays: [0, 2, 4], // 周日、二、四
    drawHour: 21,
    drawMinute: 15,
    saleHour: 20,
    saleMinute: 0,
    drawText: '每周二、四、日 21:15 开奖，当日 20:00 停售',
    claimWindowDays: 60,
    issueFormat: 'ssq', // 7 位 YYYYNNN
    balanced: { sumMin: 85, sumMax: 125, oddMin: 2, oddMax: 4, bigMin: 2, bigMax: 4, maxConsecutive: 1 },
    predict: { sumMin: 65, sumMax: 135, oddMin: 2, oddMax: 4, bigMin: 2, bigMax: 4, maxConsecutive: 1, zoneMin: 2, zoneMax: 3 },
    seedFiles: ['seed/draws-ssq.json', 'data/ssq-seed.json'],
  },
};

/** 未指定或未知时保持大乐透，兼容旧 API 调用方；界面默认双色球由 public/js/api.js 决定 */
export function normalizeGame(value) {
  const key = String(value || '').trim().toLowerCase();
  return GAMES[key] ? key : 'dlt';
}

export function gameConfig(value) {
  return GAMES[normalizeGame(value)];
}

/** 对外暴露的彩种描述（前端用来渲染标签与规则） */
export function publicGame(g) {
  const cfg = typeof g === 'string' || g == null ? gameConfig(g) : g;
  return {
    key: cfg.key,
    name: cfg.name,
    short: cfg.short,
    front: { ...cfg.front },
    back: { ...cfg.back },
    append: cfg.append,
    unitPrice: cfg.unitPrice,
    appendPrice: cfg.appendPrice,
    multipleRange: [...cfg.multipleRange],
    maxPerTicket: cfg.maxPerTicket,
    maxPerTicketWithAppend: cfg.maxPerTicketWithAppend,
    drawDays: [...cfg.drawDays],
    drawHour: cfg.drawHour,
    drawMinute: cfg.drawMinute,
    saleHour: cfg.saleHour,
    saleMinute: cfg.saleMinute,
    drawText: cfg.drawText,
    claimWindowDays: cfg.claimWindowDays,
    balanced: { ...cfg.balanced },
  };
}

export function gameList() {
  return GAME_KEYS.map((key) => publicGame(GAMES[key]));
}

/** 单位投注额：大乐透可选追加（+1 元），双色球只有 2 元基本投注 */
export function unitPriceOf(cfg, append = false) {
  return cfg.unitPrice + (cfg.append && append ? cfg.appendPrice : 0);
}

/** 一期号码的完整校验（供号码保存、备份恢复、预测基线共用） */
export function numberShapeValid(front, back, game = 'dlt') {
  const cfg = gameConfig(game);
  const okFront =
    Array.isArray(front) &&
    front.length === cfg.front.pick &&
    new Set(front).size === cfg.front.pick &&
    front.every((n) => Number.isInteger(n) && n >= 1 && n <= cfg.front.max);
  const okBack =
    Array.isArray(back) &&
    back.length === cfg.back.pick &&
    new Set(back).size === cfg.back.pick &&
    back.every((n) => Number.isInteger(n) && n >= 1 && n <= cfg.back.max);
  return okFront && okBack;
}

export function numberShapeError(front, back, game = 'dlt') {
  const cfg = gameConfig(game);
  if (
    !Array.isArray(front) ||
    front.length !== cfg.front.pick ||
    new Set(front).size !== cfg.front.pick ||
    front.some((n) => !Number.isInteger(n) || n < 1 || n > cfg.front.max)
  ) {
    return `${cfg.front.name}需要 ${cfg.front.pick} 个 01-${cfg.front.max} 之间不重复的号码`;
  }
  if (
    !Array.isArray(back) ||
    back.length !== cfg.back.pick ||
    new Set(back).size !== cfg.back.pick ||
    back.some((n) => !Number.isInteger(n) || n < 1 || n > cfg.back.max)
  ) {
    return `${cfg.back.name}需要 ${cfg.back.pick} 个 01-${cfg.back.max} 之间不重复的号码`;
  }
  return null;
}

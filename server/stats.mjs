// 统计计算：频率、遗漏、和值、奇偶、大小、区间、连号、重号、尾数。
// 所有「理论值」都是精确组合计数，不是模拟。按彩种配置计算，默认大乐透。

import { binomialTable } from './rules.mjs';
import { GAMES, gameConfig } from './games.mjs';

const C = binomialTable(40, 40);
const DEFAULT = GAMES.dlt;

export const FRONT_MAX = DEFAULT.front.max;
export const BACK_MAX = DEFAULT.back.max;

/** 号码形态。front/back 顺序任意（会排序）；game 可传彩种 key 或配置对象 */
export function profile(front, back, game = 'dlt') {
  const cfg = typeof game === 'string' ? gameConfig(game) : game;
  const { bigThreshold, zoneEdges } = cfg.front;
  const f = [...front].sort((a, b) => a - b);
  const b = [...back].sort((a, b) => a - b);
  const sum = f.reduce((s, n) => s + n, 0);
  const span = f[f.length - 1] - f[0];
  const odd = f.filter((n) => n % 2 === 1).length;
  const big = f.filter((n) => n >= bigThreshold).length;
  const [e1, e2] = zoneEdges;
  const zone = [
    f.filter((n) => n <= e1).length,
    f.filter((n) => n > e1 && n <= e2).length,
    f.filter((n) => n > e2).length,
  ];
  let consecutive = 0;
  for (let i = 1; i < f.length; i += 1) if (f[i] - f[i - 1] === 1) consecutive += 1;
  const backSum = b.reduce((s, n) => s + n, 0);
  const backOdd = b.filter((n) => n % 2 === 1).length;
  const backSpan = b.length > 1 ? b[b.length - 1] - b[0] : 0;
  const tails = new Array(10).fill(0);
  for (const n of f) tails[n % 10] += 1;
  return {
    front: f,
    back: b,
    sum,
    span,
    odd,
    even: f.length - odd,
    big,
    small: f.length - big,
    zone,
    consecutive,
    backSum,
    backOdd,
    backSpan,
    tails,
  };
}

function lastIndexMap(draws, key, max) {
  const last = new Array(max + 1).fill(-1);
  const maxGap = new Array(max + 1).fill(0);
  const gap = new Array(max + 1).fill(0);
  const count = new Array(max + 1).fill(0);
  draws.forEach((draw, idx) => {
    for (let n = 1; n <= max; n += 1) {
      if (!draw[key].includes(n)) gap[n] += 1;
    }
    for (const n of draw[key]) {
      last[n] = idx;
      count[n] += 1;
      gap[n] = 0;
    }
    for (let n = 1; n <= max; n += 1) if (gap[n] > maxGap[n]) maxGap[n] = gap[n];
  });
  return { last, maxGap, count };
}

function numberStats(slice, full, key, max, pick, theoryRate) {
  const fullIdx = lastIndexMap(full, key, max);
  const rows = [];
  for (let n = 1; n <= max; n += 1) {
    const count = slice.reduce((s, d) => s + (d[key].includes(n) ? 1 : 0), 0);
    const omission = full.length - 1 - fullIdx.last[n];
    const avgGap = (slice.length - count) / (count + 1);
    rows.push({
      n,
      count,
      rate: slice.length ? count / slice.length : 0,
      theoryRate,
      omission: fullIdx.last[n] < 0 ? full.length : omission,
      avgGap,
      maxGap: fullIdx.maxGap[n],
      totalCount: fullIdx.count[n],
      heat: count / slice.length / theoryRate,
    });
  }
  return rows;
}

/** 从 1..N 中取 k 个号码的和值分布（精确） */
export function sumDistribution(N, k) {
  const maxSum = (N * (N + 1)) / 2;
  const dp = Array.from({ length: k + 1 }, () => new Array(maxSum + 1).fill(0));
  dp[0][0] = 1;
  for (let n = 1; n <= N; n += 1) {
    for (let c = Math.min(k, n); c >= 1; c -= 1) {
      for (let s = maxSum; s >= n; s -= 1) {
        if (dp[c - 1][s - n]) dp[c][s] += dp[c - 1][s - n];
      }
    }
  }
  const total = C(N, k);
  const dist = [];
  for (let s = 0; s <= maxSum; s += 1) if (dp[k][s]) dist.push([s, dp[k][s] / total]);
  return dist;
}

function bucketize(dist, width) {
  const buckets = new Map();
  for (const [sum, p] of dist) {
    const lo = Math.floor(sum / width) * width;
    if (!buckets.has(lo)) buckets.set(lo, { lo, hi: lo + width - 1, theory: 0 });
    buckets.get(lo).theory += p;
  }
  return [...buckets.values()].sort((a, b) => a.lo - b.lo);
}

function hypergeomDist(N, K, n) {
  // N 总数、K 个「命中类别」、抽 n 个
  const out = [];
  for (let i = 0; i <= Math.min(n, K); i += 1) {
    const ways = C(K, i) * C(N - K, n - i);
    if (ways) out.push({ k: i, theory: ways / C(N, n) });
  }
  return out;
}

export function computeStats(draws, windowSize = 100, game = 'dlt') {
  const cfg = gameConfig(game);
  const full = draws;
  const size = windowSize === 0 ? full.length : Math.min(windowSize, full.length);
  const slice = full.slice(-size);
  if (!slice.length) {
    return { window: 0, empty: true };
  }

  const frontPick = cfg.front.pick;
  const backPick = cfg.back.pick;
  const front = numberStats(slice, full, 'f', cfg.front.max, frontPick, frontPick / cfg.front.max);
  const back = numberStats(slice, full, 'b', cfg.back.max, backPick, backPick / cfg.back.max);

  const profiles = slice.map((d) => profile(d.f, d.b, cfg));

  const sumDist = sumDistribution(cfg.front.max, frontPick);
  const theorySumMean = sumDist.reduce((s, [v, p]) => s + v * p, 0);
  const sumBuckets = bucketize(sumDist, 15);
  const actualSums = profiles.map((p) => p.sum);
  const sumBucketRows = sumBuckets.map((b) => {
    const count = actualSums.filter((v) => v >= b.lo && v <= b.hi).length;
    return { label: `${b.lo}-${b.hi}`, lo: b.lo, hi: b.hi, count, rate: count / size, theory: b.theory };
  });

  const backSumDist = sumDistribution(cfg.back.max, backPick);
  const backSumBuckets = bucketize(backSumDist, 4).map((b) => {
    const count = profiles.filter((p) => p.backSum >= b.lo && p.backSum <= b.hi).length;
    return { label: `${b.lo}-${b.hi}`, lo: b.lo, hi: b.hi, count, rate: count / size, theory: b.theory };
  });

  const oddDist = hypergeomDist(cfg.front.max, Math.ceil(cfg.front.max / 2), frontPick);
  const oddRows = oddDist.map(({ k, theory }) => {
    const count = profiles.filter((p) => p.odd === k).length;
    return { label: `${k}:${frontPick - k}`, k, count, rate: count / size, theory };
  });

  const bigCount = cfg.front.max - cfg.front.bigThreshold + 1;
  const bigDist = hypergeomDist(cfg.front.max, bigCount, frontPick);
  const bigRows = bigDist.map(({ k, theory }) => {
    const count = profiles.filter((p) => p.big === k).length;
    return { label: `${k}:${frontPick - k}`, k, count, rate: count / size, theory };
  });

  const zoneRows = [];
  const zoneSizes = [cfg.front.zoneEdges[0], cfg.front.zoneEdges[1] - cfg.front.zoneEdges[0], cfg.front.max - cfg.front.zoneEdges[1]];
  for (let a = 0; a <= frontPick; a += 1) {
    for (let b = 0; b <= frontPick - a; b += 1) {
      const c = frontPick - a - b;
      if (c > frontPick - 2) continue;
      if (a > zoneSizes[0] || b > zoneSizes[1] || c > zoneSizes[2]) continue;
      const ways = C(zoneSizes[0], a) * C(zoneSizes[1], b) * C(zoneSizes[2], c);
      if (!ways) continue;
      const count = profiles.filter((p) => p.zone[0] === a && p.zone[1] === b && p.zone[2] === c).length;
      zoneRows.push({ label: `${a}:${b}:${c}`, zone: [a, b, c], count, rate: count / size, theory: ways / C(cfg.front.max, frontPick) });
    }
  }
  zoneRows.sort((x, y) => y.count - x.count || y.theory - x.theory);

  const consecutiveDist = Array.from({ length: frontPick }, (_, pairs) => {
    const count = profiles.filter((p) => p.consecutive === pairs).length;
    return { pairs, count, rate: count / size };
  });

  const repeatDist = [];
  for (let k = 0; k <= frontPick; k += 1) {
    let count = 0;
    for (let idx = 1; idx < slice.length; idx += 1) {
      const prev = new Set(slice[idx - 1].f);
      const hit = slice[idx].f.filter((n) => prev.has(n)).length;
      if (hit === k) count += 1;
    }
    repeatDist.push({ k, count, rate: slice.length > 1 ? count / (slice.length - 1) : 0 });
  }

  const tails = Array.from({ length: 10 }, (_, d) => {
    const count = profiles.reduce((s, p) => s + p.tails[d], 0);
    return { d, count, rate: count / (size * frontPick) };
  });

  const spans = profiles.map((p) => p.span);
  const spanDist = [];
  const totalFront = C(cfg.front.max, frontPick);
  for (let s = frontPick - 1; s <= cfg.front.max - 1; s += 1) {
    const ways = (cfg.front.max - s) * C(s - 1, frontPick - 2);
    if (!ways) continue;
    const count = spans.filter((v) => v === s).length;
    if (!count && ways / totalFront < 0.001) continue;
    spanDist.push({ span: s, count, rate: count / size, theory: ways / totalFront });
  }

  const sortByCount = (rows, dir = -1) => [...rows].sort((a, b) => (a.count - b.count) * dir || a.n - b.n);

  return {
    game: cfg.key,
    window: size,
    total: full.length,
    from: slice[0].i,
    to: slice[slice.length - 1].i,
    fromDate: slice[0].d,
    toDate: slice[slice.length - 1].d,
    front: {
      numbers: front,
      hot: sortByCount(front, -1).slice(0, 6),
      cold: sortByCount(front, 1).slice(0, 6),
      omitted: [...front].sort((a, b) => b.omission - a.omission).slice(0, 6),
      meanCount: (size * frontPick) / cfg.front.max,
    },
    back: {
      numbers: back,
      hot: sortByCount(back, -1).slice(0, 4),
      cold: sortByCount(back, 1).slice(0, 4),
      omitted: [...back].sort((a, b) => b.omission - a.omission).slice(0, 4),
      meanCount: (size * backPick) / cfg.back.max,
    },
    sum: {
      mean: actualSums.reduce((s, v) => s + v, 0) / size,
      theoryMean: theorySumMean,
      min: Math.min(...actualSums),
      max: Math.max(...actualSums),
      buckets: sumBucketRows,
      latest: actualSums[actualSums.length - 1],
    },
    backSum: {
      mean: profiles.reduce((s, p) => s + p.backSum, 0) / size,
      theoryMean: backSumDist.reduce((s, [v, p]) => s + v * p, 0),
      buckets: backSumBuckets,
    },
    span: {
      mean: spans.reduce((s, v) => s + v, 0) / size,
      buckets: spanDist,
    },
    odd: { rows: oddRows, mean: profiles.reduce((s, p) => s + p.odd, 0) / size },
    big: { rows: bigRows, mean: profiles.reduce((s, p) => s + p.big, 0) / size },
    zone: { rows: zoneRows.slice(0, 12) },
    consecutive: { rows: consecutiveDist, withRate: consecutiveDist.filter((r) => r.pairs > 0).reduce((s, r) => s + r.rate, 0) },
    repeat: { rows: repeatDist, mean: repeatDist.reduce((s, r) => s + r.k * r.rate, 0) },
    tail: tails,
  };
}

/** 供生成器使用的轻量上下文 */
export function statsContext(draws, windowSize = 100, game = 'dlt') {
  const cfg = gameConfig(game);
  const size = windowSize === 0 ? draws.length : Math.min(windowSize, draws.length);
  const slice = draws.slice(-size);
  const last = draws[draws.length - 1] || null;
  const front = numberStats(slice, draws, 'f', cfg.front.max, cfg.front.pick, cfg.front.pick / cfg.front.max);
  const back = numberStats(slice, draws, 'b', cfg.back.max, cfg.back.pick, cfg.back.pick / cfg.back.max);
  return { game: cfg.key, window: size, front, back, last, slice };
}

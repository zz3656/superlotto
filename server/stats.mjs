// 统计计算：频率、遗漏、和值、奇偶、大小、区间、连号、重号、尾数。
// 所有「理论值」都是精确组合计数，不是模拟。

import { binomialTable } from './rules.mjs';

const C = binomialTable(40, 40);

export const FRONT_MAX = 35;
export const BACK_MAX = 12;

export function profile(front, back) {
  const f = [...front].sort((a, b) => a - b);
  const b = [...back].sort((a, b) => a - b);
  const sum = f.reduce((s, n) => s + n, 0);
  const span = f[f.length - 1] - f[0];
  const odd = f.filter((n) => n % 2 === 1).length;
  const big = f.filter((n) => n >= 18).length;
  const zone = [f.filter((n) => n <= 12).length, f.filter((n) => n >= 13 && n <= 24).length, f.filter((n) => n >= 25).length];
  let consecutive = 0;
  for (let i = 1; i < f.length; i += 1) if (f[i] - f[i - 1] === 1) consecutive += 1;
  const backSum = b.reduce((s, n) => s + n, 0);
  const backOdd = b.filter((n) => n % 2 === 1).length;
  const backSpan = b.length > 1 ? b[b.length - 1] - b[0] : 0;
  const tails = new Array(10).fill(0);
  for (const n of f) tails[n % 10] += 1;
  return { front: f, back: b, sum, span, odd, even: f.length - odd, big, small: f.length - big, zone, consecutive, backSum, backOdd, backSpan, tails };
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
  let dp = Array.from({ length: k + 1 }, () => new Array(maxSum + 1).fill(0));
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
    const key = lo;
    if (!buckets.has(key)) buckets.set(key, { lo, hi: lo + width - 1, theory: 0 });
    buckets.get(key).theory += p;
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

export function computeStats(draws, windowSize = 100) {
  const full = draws;
  const size = windowSize === 0 ? full.length : Math.min(windowSize, full.length);
  const slice = full.slice(-size);
  if (!slice.length) {
    return { window: 0, empty: true };
  }

  const front = numberStats(slice, full, 'f', FRONT_MAX, 5, 5 / 35);
  const back = numberStats(slice, full, 'b', BACK_MAX, 2, 2 / 12);

  const profiles = slice.map((d) => profile(d.f, d.b));

  const sumDist = sumDistribution(35, 5);
  const theorySumMean = sumDist.reduce((s, [v, p]) => s + v * p, 0);
  const sumBuckets = bucketize(sumDist, 15);
  const actualSums = profiles.map((p) => p.sum);
  const sumBucketRows = sumBuckets.map((b) => {
    const count = actualSums.filter((v) => v >= b.lo && v <= b.hi).length;
    return { label: `${b.lo}-${b.hi}`, lo: b.lo, hi: b.hi, count, rate: count / size, theory: b.theory };
  });

  const backSumDist = sumDistribution(12, 2);
  const backSumBuckets = bucketize(backSumDist, 4).map((b) => {
    const count = profiles.filter((p) => p.backSum >= b.lo && p.backSum <= b.hi).length;
    return { label: `${b.lo}-${b.hi}`, lo: b.lo, hi: b.hi, count, rate: count / size, theory: b.theory };
  });

  const oddTheory = hypergeomDist(35, 18, 5);
  const oddRows = oddTheory.map(({ k, theory }) => {
    const count = profiles.filter((p) => p.odd === k).length;
    return { label: `${k}:${5 - k}`, k, count, rate: count / size, theory };
  });

  const bigRows = oddTheory.map(({ k, theory }) => {
    const count = profiles.filter((p) => p.big === k).length;
    return { label: `${k}:${5 - k}`, k, count, rate: count / size, theory };
  });

  const zoneRows = [];
  for (let a = 0; a <= 5; a += 1) {
    for (let b = 0; b <= 5 - a; b += 1) {
      const c = 5 - a - b;
      if (c > 3) continue;
      const ways = C(12, a) * C(12, b) * C(11, c);
      if (!ways) continue;
      const count = profiles.filter((p) => p.zone[0] === a && p.zone[1] === b && p.zone[2] === c).length;
      zoneRows.push({ label: `${a}:${b}:${c}`, zone: [a, b, c], count, rate: count / size, theory: ways / C(35, 5) });
    }
  }
  zoneRows.sort((x, y) => y.count - x.count || y.theory - x.theory);

  const consecutiveDist = [0, 1, 2, 3, 4].map((pairs) => {
    const count = profiles.filter((p) => p.consecutive === pairs).length;
    return { pairs, count, rate: count / size };
  });

  const repeatDist = [];
  for (let k = 0; k <= 5; k += 1) {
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
    return { d, count, rate: count / (size * 5) };
  });

  const spans = profiles.map((p) => p.span);
  const spanDist = [];
  for (let s = 4; s <= 34; s += 1) {
    const ways = (s >= 4 ? Math.max(0, 35 - s) : 0) * C(Math.max(0, s - 1), 3);
    if (!ways) continue;
    const count = spans.filter((v) => v === s).length;
    if (!count && ways / C(35, 5) < 0.001) continue;
    spanDist.push({ span: s, count, rate: count / size, theory: ways / C(35, 5) });
  }

  const sortByCount = (rows, dir = -1) => [...rows].sort((a, b) => (a.count - b.count) * dir || a.n - b.n);

  return {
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
      meanCount: (size * 5) / 35,
    },
    back: {
      numbers: back,
      hot: sortByCount(back, -1).slice(0, 4),
      cold: sortByCount(back, 1).slice(0, 4),
      omitted: [...back].sort((a, b) => b.omission - a.omission).slice(0, 4),
      meanCount: (size * 2) / 12,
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
export function statsContext(draws, windowSize = 100) {
  const size = windowSize === 0 ? draws.length : Math.min(windowSize, draws.length);
  const slice = draws.slice(-size);
  const last = draws[draws.length - 1] || null;
  const front = numberStats(slice, draws, 'f', FRONT_MAX, 5, 5 / 35);
  const back = numberStats(slice, draws, 'b', BACK_MAX, 2, 2 / 12);
  return { window: size, front, back, last, slice };
}

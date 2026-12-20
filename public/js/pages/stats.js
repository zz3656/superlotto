import { h, el, pad2, fmtInt, fmtPct, shortDate } from '../util.js';
import { panel, section, row, badge, notice, seg, bars, legend } from '../ui.js';

export const title = '统计';

const WINDOWS = [
  { value: 30, label: '30 期' },
  { value: 50, label: '50 期' },
  { value: 100, label: '100 期' },
  { value: 200, label: '200 期' },
  { value: 'all', label: '全部' },
];

let currentWindow = Number(localStorage.getItem('sl-stats-window')) || 100;

function heatGrid(rows, kind, size) {
  const max = Math.max(...rows.map((r) => r.count), 1);
  const min = Math.min(...rows.map((r) => r.count));
  const avgGap = size / 7; // 单个号码平均每 7 期出现一次的粗基准
  return h`<div class="heatgrid">
    ${rows.map((r) => {
      const ratio = max === min ? 0.5 : (r.count - min) / (max - min);
      const pct = 1 + ratio * 15;
      const cold = r.omission > avgGap * 2;
      return h`<div class="heatcell ${cold ? 'omitted' : ''}"
        style="background: color-mix(in oklch, var(--ink) ${pct.toFixed(1)}%, var(--bg))"
        title="${pad2(r.n)} 号：出现 ${r.count} 次，当前遗漏 ${r.omission} 期">
        <span class="hn">${pad2(r.n)}</span>
        <span class="hc">${r.count}</span>
      </div>`;
    })}
  </div>`;
}

function rankList(rows, valueFn, labelFn = (r) => pad2(r.n)) {
  return h`<div class="rank">
    ${rows.map(
      (r, i) => h`<div class="rank-item">
        <span class="rk">${i + 1}</span>
        <span class="num" style="font-weight:600">${labelFn(r)}</span>
        <span class="rv">${valueFn(r)}</span>
      </div>`
    )}
  </div>`;
}

function distRows(rows, size) {
  return rows.map((r) => ({
    label: r.label,
    value: r.count,
    theory: r.theory * size,
    extra: fmtPct(r.rate, 0),
  }));
}

function buildBody(stats, cfg) {
  const size = stats.window;
  return h`<div class="stack" style="gap:var(--sp-5)">
    ${section(
      `${cfg.front.name}号码分布`,
      panel(h`<div class="stack-sm">
        ${heatGrid(stats.front.numbers, 'front', size)}
        ${legend([
          { label: '底色越深 = 出现越多', color: 'color-mix(in oklch, var(--ink) 26%, var(--bg))' },
          { label: '下方小字 = 出现次数', color: 'var(--ink-3)', width: 0 },
          { label: '底线 = 当前遗漏偏大', color: 'var(--warn)', width: 10 },
        ])}
      </div>`),
      `${stats.from} — ${stats.to}`
    )}

    ${panel(
      h`<div class="three-col">
        <div>
          <div class="mini-title">热号（出现最多）</div>
          ${rankList(stats.front.hot.slice(0, 5), (r) => `${r.count} 次`)}
        </div>
        <div>
          <div class="mini-title">冷号（出现最少）</div>
          ${rankList(stats.front.cold.slice(0, 5), (r) => `${r.count} 次`)}
        </div>
        <div>
          <div class="mini-title">当前遗漏最大</div>
          ${rankList(stats.front.omitted.slice(0, 5), (r) => `${r.omission} 期`)}
        </div>
      </div>`
    )}

    ${section(
      `${cfg.front.name}和值分布`,
      panel(h`<div class="stack-sm">
        ${bars(stats.sum.buckets.map((b) => ({ label: b.label, value: b.count, theory: b.theory * size, extra: fmtPct(b.rate, 0) })))}
        ${legend([
          { label: '实际期数', color: 'var(--ink)' },
          { label: '理论值', color: 'var(--front)', width: 3 },
        ])}
        <div class="rows">
          ${row('本期窗口平均和值', stats.sum.mean.toFixed(1))}
          ${row('理论均值', stats.sum.theoryMean.toFixed(1))}
          ${row('区间', `${stats.sum.min} — ${stats.sum.max}`)}
        </div>
      </div>`),
      `窗口 ${size} 期`
    )}

    ${section(
      '形态分布',
      panel(h`<div class="stack" style="gap:var(--sp-4)">
        <div class="stack-sm">
          <div class="mini-title">奇偶比（奇:偶）</div>
          ${bars(distRows(stats.odd.rows, size))}
        </div>
        <div class="stack-sm">
          <div class="mini-title">大小比（大:小，大 = ${cfg.front.bigThreshold}-${cfg.front.max}）</div>
          ${bars(distRows(stats.big.rows, size))}
        </div>
        <div class="stack-sm">
          <div class="mini-title">三区比（${cfg.front.zoneLabels}）</div>
          ${bars(
            stats.zone.rows.slice(0, 8).map((r) => ({
              label: r.label,
              value: r.count,
              theory: r.theory * size,
              extra: fmtPct(r.rate, 0),
            }))
          )}
        </div>
      </div>`)
    )}

    ${panel(
      h`<div class="stack" style="gap:var(--sp-4)">
        <div class="stack-sm">
          <div class="mini-title">连号组数</div>
          ${bars(stats.consecutive.rows.map((r) => ({ label: `${r.pairs} 组`, value: r.count, extra: fmtPct(r.rate, 0) })))}
        </div>
        <div class="stack-sm">
          <div class="mini-title">与上期重号个数</div>
          ${bars(stats.repeat.rows.map((r) => ({ label: `${r.k} 个`, value: r.count, extra: fmtPct(r.rate, 0) })))}
        </div>
        <div class="stack-sm">
          <div class="mini-title">尾数分布（${cfg.front.name}）</div>
          ${bars(stats.tail.map((t) => ({ label: `尾 ${t.d}`, value: t.count, extra: fmtPct(t.rate, 0) })))}
        </div>
      </div>`
    )}

    ${section(
      `${cfg.back.name}号码分布`,
      panel(h`<div class="stack-sm">
        ${heatGrid(stats.back.numbers, 'back', size)}
        <div class="three-col">
          <div>
            <div class="mini-title">热号</div>
            ${rankList(stats.back.hot.slice(0, 4), (r) => `${r.count} 次`)}
          </div>
          <div>
            <div class="mini-title">冷号</div>
            ${rankList(stats.back.cold.slice(0, 4), (r) => `${r.count} 次`)}
          </div>
          <div>
            <div class="mini-title">遗漏最大</div>
            ${rankList(stats.back.omitted.slice(0, 4), (r) => `${r.omission} 期`)}
          </div>
        </div>
      </div>`)
    )}

    ${notice(
      h`<span><strong>怎么读这些数：</strong>理论值是精确组合计算出来的期望，实际值围绕它波动，窗口越小波动越大。
      任何「热号会继续热」「冷号该回补」的说法都没有概率依据 —— 每期开奖相互独立。</span>`
    )}
  </div>`;
}

export async function render(ctx) {
  const overview = await ctx.loadOverview();
  const cfg = overview.game;
  const data = await ctx.api.stats(currentWindow);
  const stats = data.stats;

  const node = el(h`<div class="stack" style="gap:var(--sp-4)">
    <div class="spread">
      ${seg('window', WINDOWS, currentWindow)}
      <span class="faint" style="font-size:var(--fs-xs)">${shortDate(stats.fromDate)} 起</span>
    </div>
    <div data-ref="body">${stats.empty ? panel(h`<p class="muted">还没有开奖数据，请先在开奖页同步。</p>`) : buildBody(stats, cfg)}</div>
  </div>`);

  const body = node.querySelector('[data-ref="body"]');

  ctx.register('seg', async (data2, target) => {
    const value = data2.value === 'all' ? 'all' : Number(data2.value);
    currentWindow = value;
    localStorage.setItem('sl-stats-window', String(value));
    for (const btn of node.querySelectorAll('[data-seg="window"] button')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.value) === String(data2.value) ? 'true' : 'false');
    }
    body.replaceChildren(el(h`<div class="skeleton" style="height:200px"></div>`));
    const fresh = await ctx.api.stats(currentWindow);
    body.replaceChildren(el(fresh.stats.empty ? h`<p class="muted">没有数据</p>` : buildBody(fresh.stats, cfg)));
  });

  return {
    node,
    title: '统计',
    sub: `窗口 ${stats.window} 期 · 共 ${fmtInt(stats.total)} 期历史`,
  };
}

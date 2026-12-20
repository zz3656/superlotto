import { h, el, raw, fmtAmount, fmtYi, fmtInt, weekdayOf, shortDate, fmtOneIn } from '../util.js';
import { balls, panel, section, row, badge, notice, meter } from '../ui.js';

export const title = '开奖';

const POOL_SCALE = 1000000000; // 进度条以 10 亿为满格
const POOL_TICK = 800000000;

function humanize(mins) {
  const m = Math.max(0, Math.round(mins));
  if (m >= 1440) {
    const d = Math.floor(m / 1440);
    const h = Math.round((m % 1440) / 60);
    return h ? `${d} 天 ${h} 小时` : `${d} 天`;
  }
  if (m >= 60) return `${Math.floor(m / 60)} 小时 ${m % 60} 分`;
  return `${m} 分钟`;
}

function countdownText(nextDraw) {
  if (!nextDraw) return '';
  const drawAt = Date.parse(`${nextDraw.date}T${nextDraw.drawAt}:00+08:00`);
  const cutoff = Date.parse(`${nextDraw.date}T${nextDraw.saleCutoff}:00+08:00`);
  const now = Date.now();
  if (now >= drawAt) return '正在开奖';
  if (now >= cutoff) return `本期已停售 · 距开奖 ${humanize((drawAt - now) / 60000)}`;
  return `销售中 · 距停售 ${humanize((cutoff - now) / 60000)}`;
}

function latestBlock(overview) {
  const draw = overview.latest;
  if (!draw) {
    return panel(
      h`<div class="stack-sm">
        <div class="empty-title">还没有开奖数据</div>
        <p class="empty-desc muted">点下方同步按钮从官方接口拉取开奖结果。</p>
      </div>`
    );
  }

  const cfg = overview.game || {};
  const pool = overview.pool;
  const scale = pool.scale || POOL_SCALE;
  const threshold = pool.threshold || POOL_TICK;
  const ratio = Math.min(1, (pool.amount || 0) / scale);
  const gapToTick = threshold - (pool.amount || 0);
  const tickUnit = cfg.key === 'ssq' ? '特别规定' : '档';
  const thresholdYi = Number((threshold / 1e8).toFixed(2));
  const poolNote = pool.high
    ? pool.note
    : `距 ${thresholdYi} 亿${tickUnit}还差 ${fmtYi(Math.max(0, gapToTick))} 亿元`;

  const floating = draw.prizes.filter((p) => p.floating);
  const fixed = draw.prizes.filter((p) => !p.floating);

  return panel(
    h`<div class="stack">
      <div class="spread">
        <div class="cluster" style="gap:8px">
          <span style="font-weight:650" class="num">第 ${draw.issue} 期</span>
          <span class="faint">${shortDate(draw.date)} ${draw.weekday}</span>
        </div>
        ${badge(draw.levelLabel || `${(draw.prizes || []).length} 奖级`)}
      </div>

      ${balls(draw.front, draw.back, { size: 'lg', animate: true })}

      <div class="cluster" style="gap:6px">
        <span class="badge">和值 ${draw.profile.sum}</span>
        <span class="badge">奇偶 ${draw.profile.odd}:${draw.profile.even}</span>
        <span class="badge">大小 ${draw.profile.big}:${draw.profile.small}</span>
        <span class="badge">区间 ${draw.profile.zone.join(':')}</span>
        ${draw.profile.consecutive ? badge(`连号 ${draw.profile.consecutive}`) : ''}
      </div>

      <hr class="divider" />

      <div class="stack-sm" style="gap:6px">
        <div class="spread">
          <span class="metric-label">${pool.label || '本期奖池（开奖前）'}</span>
          ${pool.high ? badge(pool.badge || '≥ 8 亿', 'warn') : badge(pool.badge || '< 8 亿')}
        </div>
        <div class="metric">
          <span class="metric-value">${fmtYi(pool.amount)}</span>
          <span class="metric-unit">亿元</span>
        </div>
        ${meter(ratio, { high: pool.high, tick: threshold / scale, label: poolNote })}
        <span class="faint" style="font-size:var(--fs-xs)">${poolNote}</span>
      </div>

      <hr class="divider" />

      <div class="rows">
        ${floating.map((p) =>
          row(
            p.name,
            h`<span>${p.amount >= 10000 ? fmtAmount(p.amount) : `${fmtInt(p.amount)} 元`} <span class="faint">· ${fmtInt(p.count)} 注</span></span>`
          )
        )}
      </div>

      <div class="prize-grid">
        ${fixed.map((p) =>
          h`<div class="prize-cell">
            <span class="pg-name">${p.name}</span>
            <span class="pg-amt num">${fmtInt(p.amount)}<span class="pg-unit"> 元</span></span>
            <span class="pg-cnt num">${fmtInt(p.count)} 注</span>
          </div>`
        )}
      </div>
    </div>`
  );
}

function nextBlock(overview) {
  const next = overview.nextDraw;
  if (!next) return '';
  return panel(
    h`<div class="stack-sm">
      <div class="spread">
        <div class="cluster" style="gap:8px">
          <span style="font-weight:650" class="num">第 ${next.issue} 期</span>
          <span class="faint">${next.weekday} ${shortDate(next.date)} ${next.drawAt} 开奖</span>
        </div>
        ${next.pending ? badge('开奖中', 'warn') : next.saleOpen ? badge('可投注', 'good') : badge('已停售')}
      </div>
      <div class="cluster" style="gap:8px; font-size:var(--fs-sm); color:var(--ink-2)">
        <span class="num">${countdownText(next)}</span>
        <span class="faint">·</span>
        <span class="faint">当日 ${next.saleCutoff} 停售</span>
      </div>
      ${overview.poolHint
        ? h`<div class="faint" style="font-size:var(--fs-xs)">${overview.poolHint}</div>`
        : ''}
    </div>`
  );
}

function recentBlock(items) {
  if (!items.length) return '';
  return panel(
    h`<div class="rows">
      ${items.map(
        (d) => h`<a class="row" href="#/draw/${d.issue}" style="text-decoration:none; color:inherit">
          <span class="row-label" style="gap:10px">
            <span class="num" style="min-width:52px">${d.issue}</span>
            <span class="faint" style="min-width:64px">${shortDate(d.date)}</span>
            ${balls(d.front, d.back, { size: 'sm' })}
          </span>
          <span class="row-value faint" style="font-size:var(--fs-xs)">›</span>
        </a>`
      )}
    </div>`,
    { flush: true }
  );
}

function quickPlaceholder(cfg) {
  const front = Array.from({ length: cfg.front.pick }, (_, i) => String(i + 1).padStart(2, '0'));
  const back = Array.from({ length: cfg.back.pick }, (_, i) => String(i + 1).padStart(2, '0'));
  return `${front.join(' ')} + ${back.join(' ')}`;
}

function parseQuickNumbers(input, cfg) {
  const text = String(input || '').trim();
  if (!text) return { error: '请输入一注号码' };
  const groups = text.split(/[+＋|｜]/).map((part) => (part.match(/\d+/g) || []).map(Number));
  let front;
  let back;
  const total = cfg.front.pick + cfg.back.pick;
  if (groups.length === 2) {
    [front, back] = groups;
  } else if (groups.length === 1 && groups[0].length === total) {
    front = groups[0].slice(0, cfg.front.pick);
    back = groups[0].slice(cfg.front.pick);
  } else {
    return { error: `格式应为${cfg.front.name} ${cfg.front.pick} 个号 + ${cfg.back.name} ${cfg.back.pick} 个号，例如 ${quickPlaceholder(cfg)}` };
  }
  if (front.length !== cfg.front.pick || new Set(front).size !== cfg.front.pick || front.some((n) => n < 1 || n > cfg.front.max)) {
    return { error: `${cfg.front.name}需要 ${cfg.front.pick} 个 01–${cfg.front.max} 之间不重复的号码` };
  }
  if (back.length !== cfg.back.pick || new Set(back).size !== cfg.back.pick || back.some((n) => n < 1 || n > cfg.back.max)) {
    return { error: `${cfg.back.name}需要 ${cfg.back.pick} 个 01–${cfg.back.max} 之间不重复的号码` };
  }
  return { front: front.sort((a, b) => a - b), back: back.sort((a, b) => a - b) };
}

function quickCheckBlock(overview) {
  const draw = overview.latest;
  if (!draw) return '';
  const cfg = overview.game;
  const placeholder = quickPlaceholder(cfg);
  return panel(
    h`<div class="stack-sm">
      <div class="spread">
        <span style="font-weight:650">快捷验票</span>
        <span class="faint" style="font-size:var(--fs-xs)">对照第 ${draw.issue} 期开奖号码</span>
      </div>
      <p class="faint" style="font-size:var(--fs-xs); margin:0">
        输入或粘贴一注号码（如 ${placeholder}），立即核对是否中奖，不保存。
      </p>
      <div class="cluster" style="gap:8px">
        <input class="input input-sm" data-ref="quick-input" placeholder="${placeholder}"
          inputmode="numeric" maxlength="80" aria-label="输入要核对的号码"
          style="flex:1; min-width:190px" />
        <button class="btn btn-ghost btn-sm" data-act="quick-check">核对</button>
      </div>
      <div data-ref="quick-result" aria-live="polite"></div>
    </div>`
  );
}

function meBlock(user, summary) {
  if (!user) return '';
  const pending = summary?.pending ?? 0;
  const won = summary?.won ?? 0;
  const wins = summary?.winCount ?? 0;
  return h`<a href="#/mine" class="panel" style="display:flex; align-items:center; gap:var(--sp-3); text-decoration:none; color:inherit">
    <span class="avatar" style="width:36px;height:36px;font-size:var(--fs-sm)">${user.username.slice(0, 1).toUpperCase()}</span>
    <span class="stack-sm" style="gap:2px; flex:1; min-width:0">
      <span style="font-weight:600">${user.username}</span>
      <span class="faint" style="font-size:var(--fs-xs)">
        ${summary ? `${summary.count} 注 · ${pending} 注待开奖${wins ? ` · 已中奖 ${wins} 次` : ''}` : '查看我的号码本'}
      </span>
    </span>
    <span class="cluster" style="gap:4px">
      ${won > 0 ? h`<span class="badge badge-good">+${fmtAmount(won)}</span>` : ''}
      <span class="faint">›</span>
    </span>
  </a>`;
}

export async function render(ctx) {
  const overview = await ctx.loadOverview();
  const stats = overview.stats;
  const user = ctx.state.user || overview.user;
  let summary = null;
  if (user) {
    try {
      summary = (await ctx.api.mySummary()).summary;
    } catch {
      summary = null;
    }
  }

  const sync = overview.sync || {};
  const timeFmt = (iso) =>
    new Date(iso).toLocaleString('zh-CN', { hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const syncLabel = stats.lastSyncAt ? `数据更新于 ${timeFmt(stats.lastSyncAt)}` : '尚未同步过官方数据';
  const autoSyncLine = !sync.enabled
    ? '自动同步已关闭（手动点「立即同步」）'
    : sync.mode === 'fast'
      ? `${sync.reason} · 每 ${sync.fastIntervalSec} 秒检查一次`
      : `自动同步：每 ${sync.slowIntervalMin} 分钟检查一次${sync.nextAt ? ` · 下次 ${timeFmt(sync.nextAt)}` : ''}`;

  const node = el(h`<div class="stack" style="gap:var(--sp-5)">
    ${meBlock(user, summary)}
    ${latestBlock(overview)}
    ${nextBlock(overview)}
    ${quickCheckBlock(overview)}
    ${section('最近 10 期', recentBlock(overview.recent), h`<a href="#/stats" style="color:inherit;text-decoration:none">看统计 →</a>`)}
    ${panel(
      h`<div class="stack-sm">
        <div class="spread">
          <span class="row-label">${syncLabel}</span>
          ${user?.role === 'admin'
            ? h`<button class="btn btn-ghost btn-sm" data-act="sync">立即同步</button>`
            : ''}
        </div>
        <span class="faint" style="font-size:var(--fs-xs)">${autoSyncLine}</span>
        <span class="faint" style="font-size:var(--fs-xs)">
          共 ${fmtInt(stats.draws)} 期 · 数据源：${overview.game.key === 'ssq' ? '中国福利彩票官网（cwl.gov.cn）' : '中国体彩网官方接口'} · 每注一等奖概率 ${fmtOneIn(overview.odds.oneIn)}
        </span>
      </div>`
    )}
    ${notice(
      h`<span><strong>理性购彩。</strong>每注号码中奖概率完全相同，统计与选号不改变概率。彩票是娱乐支出，请量力而行。</span>`
    )}
  </div>`);

  ctx.register('quick-check', async (data, target) => {
    const input = node.querySelector('[data-ref="quick-input"]');
    const out = node.querySelector('[data-ref="quick-result"]');
    const parsed = parseQuickNumbers(input?.value, overview.game);
    if (parsed.error) {
      out.replaceChildren(el(notice(h`<span>${parsed.error}</span>`, 'warn')));
      return;
    }
    target.disabled = true;
    try {
      const res = await ctx.api.evaluate({
        issue: overview.latest.issue,
        items: [{ front: parsed.front, back: parsed.back, append: false, multiple: 1 }],
      });
      const r = res.items[0].result;
      out.replaceChildren(
        el(
          r.won
            ? notice(
                h`<span><strong>${r.name}</strong>（命中 ${r.frontHit}+${r.backHit}）· 基本投注 2 元中奖 ${fmtInt(r.amount)} 元</span>`,
                'good'
              )
            : notice(h`<span>未中奖（命中 ${r.frontHit}+${r.backHit}）。单注 2 元，请理性购彩。</span>`)
        )
      );
    } catch (err) {
      out.replaceChildren(el(notice(h`<span>${err.message || '核对失败'}</span>`, 'bad')));
    } finally {
      target.disabled = false;
    }
  });

  ctx.register('sync', async (data, target) => {
    target.disabled = true;
    target.textContent = '同步中…';
    try {
      const res = await ctx.api.sync();
      await ctx.loadOverview(true);
      ctx.toast(res.ok ? (res.added ? `已更新，新增 ${res.added} 期` : '已是最新') : '同步失败');
      ctx.nav('#/home');
    } finally {
      target.disabled = false;
      target.textContent = '立即同步';
    }
  });

  return { node };
}

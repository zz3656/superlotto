import { h, el, pad2, fmtInt, fmtAmount, fmtPct, shortDate } from '../util.js';
import { balls, panel, section, row, badge, notice, empty, bars, legend } from '../ui.js';

export const title = '预测';

function pct(value, digits = 1) {
  return Number.isFinite(value) ? `${(value * 100).toFixed(digits)}%` : '—';
}

function currentBlock(data) {
  const cur = data.current;
  if (!cur) {
    return panel(
      empty(
        '还没有待开奖的预测',
        '预测会在每一期开奖前自动生成并冻结。也可以手动为下一期生成一注。',
        h`<button class="btn btn-ghost btn-sm" data-act="run">为下一期生成</button>`
      )
    );
  }
  const when = data.nextDraw
    ? `${shortDate(data.nextDraw.date)} ${data.nextDraw.weekday} ${data.nextDraw.drawAt} 开奖`
    : '';
  return panel(
    h`<div class="stack">
      <div class="spread">
        <div class="cluster" style="gap:8px">
          <span style="font-weight:650" class="num">第 ${cur.issue} 期</span>
          <span class="faint" style="font-size:var(--fs-xs)">${when}</span>
        </div>
        ${badge('已冻结')}
      </div>

      ${balls(cur.front, cur.back, { size: 'lg' })}

      <div class="cluster" style="gap:6px">
        <span class="badge">和值 ${cur.profile.sum}</span>
        <span class="badge">奇偶 ${cur.profile.odd}:${cur.profile.even}</span>
        <span class="badge">大小 ${cur.profile.big}:${cur.profile.small}</span>
        <span class="badge">区间 ${cur.profile.zone.join(':')}</span>
      </div>

      ${cur.reasons?.length
        ? h`<div class="ticket-reasons">依据：${cur.reasons.join('；')}</div>`
        : ''}

      <hr class="divider" />
      <div class="spread" style="font-size:var(--fs-xs); color:var(--ink-3)">
        <span>生成于 ${new Date(cur.createdAt).toLocaleString('zh-CN', { hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
        <span>参考至第 ${cur.basedOn?.draws || '—'} 期</span>
      </div>
    </div>`
  );
}

function statsBlock(summary) {
  const cells = [
    ['已开奖', `${fmtInt(summary.drawn)}`, '期'],
    ['中奖', `${fmtInt(summary.wins)}`, '次'],
    ['投入', `${fmtInt(summary.spent)}`, '元'],
    ['中奖金额', `${fmtInt(summary.won)}`, '元'],
  ];
  return h`<div class="stat-grid">
    ${cells.map(
      ([label, value, unit]) => h`<div>
        <span class="metric-label">${label}</span>
        <span class="metric" style="gap:2px">
          <span class="metric-value num" style="font-size:var(--fs-lg)">${value}</span>
          <span class="metric-unit" style="font-size:var(--fs-2xs)">${unit}</span>
        </span>
      </div>`
    )}
  </div>`;
}

function compareBlock(data) {
  const { summary, baseline } = data;
  const rows = [
    { label: '模型', value: summary.winRate * 100 },
    { label: '随机基线', value: baseline.winRate * 100 },
    { label: '理论期望', value: summary.theoretical * 100 },
  ];
  return panel(
    h`<div class="stack-sm">
      ${bars(rows, { max: 100, format: (v) => `${v.toFixed(1)}%` })}
      ${legend([
        { label: `模型：${summary.wins}/${summary.drawn} 期`, color: 'var(--ink)' },
        { label: `随机：${baseline.wins}/${baseline.tickets} 注`, color: 'var(--ink-3)', width: 0 },
        { label: `理论：${pct(summary.theoretical)}`, color: 'var(--front)', width: 3 },
      ])}
      <p class="faint" style="font-size:var(--fs-xs); margin-top:2px">
        随机基线是同期用纯随机生成的 ${baseline.perIssue} 注/期，不花钱，只用来判断模型结果是否超出噪声。
      </p>
      ${baseline.tickets
        ? h`<p class="faint" style="font-size:var(--fs-xs); margin:0">
            基线共 ${fmtInt(baseline.tickets)} 注，中奖 ${baseline.wins} 次（理论期望 ${baseline.expectedWins.toFixed(2)} 次），
            中奖金额 ${fmtAmount(baseline.won)}。模型中奖 ${summary.wins} 次，投入 ${fmtInt(summary.spent)} 元，中奖 ${fmtAmount(summary.won)} 元。
          </p>`
        : ''}
    </div>`
  );
}

function historyBlock(items) {
  const drawn = items.filter((i) => i.drawn);
  if (!drawn.length) {
    return panel(
      h`<p class="faint" style="font-size:var(--fs-sm)">还没有开奖记录。第 ${items[0]?.issue || '—'} 期开奖后这里会自动出现核对结果。</p>`
    );
  }
  return panel(
    h`<div>
      ${drawn.map(
        (it) => h`<div class="win-item" style="align-items:flex-start; flex-direction:column; gap:6px; padding:10px 0">
          <div class="spread" style="width:100%">
            <span class="cluster" style="gap:6px">
              <span class="num faint" style="min-width:44px">${it.issue}</span>
              ${it.result?.won
                ? badge(it.result.name, it.result.level <= 2 ? 'good' : it.result.level <= 4 ? 'warn' : '')
                : badge('未中奖')}
              <span class="faint" style="font-size:var(--fs-2xs)">命中 ${it.result?.frontHit ?? '—'}+${it.result?.backHit ?? '—'}</span>
            </span>
            <span class="num" style="color:${it.result?.won ? 'var(--good)' : 'var(--ink-3)'}; font-weight:600">
              ${it.result?.won ? `+${fmtAmount(it.result.amount)}` : '—'}
            </span>
          </div>
          <div class="cluster" style="gap:10px; flex-wrap:wrap">
            <span class="cluster" style="gap:4px">
              <span class="faint" style="font-size:var(--fs-2xs)">预测</span>
              ${balls(it.front, it.back, { size: 'sm' })}
            </span>
            <span class="cluster" style="gap:4px">
              <span class="faint" style="font-size:var(--fs-2xs)">开奖</span>
              ${balls(it.draw.front, it.draw.back, { size: 'sm' })}
            </span>
          </div>
        </div>`
      )}
    </div>`
  );
}

export async function render(ctx) {
  const data = await ctx.api.predictions();

  const node = el(h`<div class="stack" style="gap:var(--sp-4)">
    ${section('本期预测', currentBlock(data), data.modelLabel)}
    ${statsBlock(data.summary)}
    ${section('模型 vs 随机 vs 理论', compareBlock(data), data.summary.drawn ? `${data.summary.drawn} 期样本` : '还没有样本')}
    ${section('历史核对', historyBlock(data.items), `${data.items.length} 期`)}
    ${notice(
      h`<span><strong>这是一场对照实验，不是预测能力。</strong>每期开奖相互独立，任何模型都无法提高中奖概率（一等奖始终 1/${fmtInt(data.odds?.total || 0)}）。
      号码在开奖前冻结、开奖后核对，旁边的随机基线就是用来验证结果是否只是运气——样本越多，模型越会收敛到和随机一样。</span>`
    )}
  </div>`);

  ctx.register('run', async (data2, target) => {
    target.disabled = true;
    target.textContent = '生成中…';
    try {
      const res = await ctx.api.runPrediction();
      ctx.toast(res.created ? '已为下一期生成并冻结预测' : '下一期已经有预测了');
      ctx.nav('#/predict');
    } finally {
      target.disabled = false;
      target.textContent = '为下一期生成';
    }
  });

  return {
    node,
    title: '预测',
    sub: data.summary.drawn
      ? `${data.summary.drawn} 期 · 中奖 ${data.summary.wins} 次 · ${pct(data.summary.winRate)}`
      : `等待第 ${data.current?.issue || '下一'} 期开奖`,
  };
}

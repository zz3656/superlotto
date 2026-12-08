import { h, el, fmtAmount, fmtYi, fmtInt, shortDate } from '../util.js';
import { balls, panel, section, row, badge, notice } from '../ui.js';

export const title = '开奖详情';

export async function render(ctx, params) {
  const issue = params?.issue;
  const { draw } = await ctx.api.draw(issue);

  const prizeRows = draw.prizes.map((p) =>
    row(
      p.name,
      h`<span>${p.amount >= 10000 ? fmtAmount(p.amount) : `${fmtInt(p.amount)} 元`} <span class="faint">· ${fmtInt(p.count)} 注</span></span>`
    )
  );

  const node = el(h`<div class="stack" style="gap:var(--sp-5)">
    ${panel(
      h`<div class="stack">
        <div class="spread">
          <div class="cluster" style="gap:8px">
            <span style="font-weight:650" class="num">第 ${draw.issue} 期</span>
            <span class="faint">${shortDate(draw.date)} ${draw.weekday}</span>
          </div>
          ${badge(draw.rulesetLabel)}
        </div>
        ${balls(draw.front, draw.back, { size: 'lg', animate: true })}
        <div class="rows">
          ${row('前区和值', String(draw.profile.sum))}
          ${row('跨度', `${draw.profile.span}`)}
          ${row('奇偶比', `${draw.profile.odd}:${draw.profile.even}`)}
          ${row('大小比', `${draw.profile.big}:${draw.profile.small}`)}
          ${row('三区比', draw.profile.zone.join(':'))}
          ${row('连号', draw.profile.consecutive ? `${draw.profile.consecutive} 组` : '无')}
          ${row('后区和值', String(draw.profile.backSum))}
        </div>
      </div>`
    )}

    ${section(
      '各奖级',
      panel(h`<div class="rows">${prizeRows.length ? prizeRows : h`<div class="faint">该期未公布奖级明细</div>`}</div>`)
    )}

    ${section(
      '奖池',
      panel(
        h`<div class="rows">
          ${row('开奖前奖池', `${fmtYi(draw.poolBefore)} 亿元`, { strong: true })}
          ${row('开奖后奖池', `${fmtYi(draw.poolAfter)} 亿元`)}
          ${row('固定奖档位', draw.poolHigh ? '上浮档（≥8 亿）' : '常规档（<8 亿）')}
        </div>`
      )
    )}

    <div class="cluster" style="gap:8px">
      <a class="btn btn-ghost btn-sm" href="#/mine" style="text-decoration:none">去验票</a>
      <button class="btn btn-ghost btn-sm" data-act="copy">复制号码</button>
      <a class="btn btn-quiet btn-sm" href="#/home" style="text-decoration:none">返回列表</a>
    </div>

    ${notice('开奖数据来自中国体彩网官方接口；固定奖金额按当期奖池是否达到 8 亿元分档。')}
  </div>`);

  ctx.register('copy', async () => {
    const text = `${draw.front.map((n) => String(n).padStart(2, '0')).join(' ')} + ${draw.back
      .map((n) => String(n).padStart(2, '0'))
      .join(' ')}`;
    try {
      await navigator.clipboard.writeText(text);
      ctx.toast('已复制');
    } catch {
      ctx.toast('复制失败，请长按号码手动复制');
    }
  });

  return { node, title: `第 ${draw.issue} 期`, sub: `${shortDate(draw.date)} ${draw.weekday}` };
}

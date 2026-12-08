import { h, el, pad2, fmtInt, fmtAmount, shortDate } from '../util.js';
import { balls, panel, section, row, badge, notice, empty } from '../ui.js';

export const title = '我的号码';

let issueFilter = 'all';

function statusBadge(t) {
  if (t.pending) return h`<span class="badge">待第 ${t.issue} 期开奖</span>`;
  if (!t.result) return h`<span class="badge">无开奖数据</span>`;
  if (!t.result.won) {
    return h`<span class="badge">未中奖 <span class="faint">${t.result.frontHit}+${t.result.backHit}</span></span>`;
  }
  const kind = t.result.level <= 2 ? 'good' : t.result.level <= 4 ? 'warn' : '';
  return h`<span class="badge ${kind ? `badge-${kind}` : ''}">${t.result.name}
    <span class="faint">${t.result.frontHit}+${t.result.backHit}</span></span>`;
}

function ticketRow(t) {
  const amount = t.result?.won ? t.result.amount : 0;
  const muted = t.pending ? 'var(--ink-3)' : amount ? 'var(--good)' : 'var(--ink-3)';
  return h`<article class="ticket" data-id="${t.id}">
    <div class="ticket-head">
      <span class="cluster" style="gap:6px">
        ${statusBadge(t)}
        ${t.append ? badge('追加') : ''}
        ${t.multiple > 1 ? badge(`${t.multiple} 倍`) : ''}
      </span>
      <span class="faint num" style="font-size:var(--fs-xs); color:${muted}">
        ${amount ? `+${fmtAmount(amount)}` : `−${t.cost} 元`}
      </span>
    </div>
    ${balls(t.front, t.back, { size: 'sm' })}
    <div class="spread" style="font-size:var(--fs-xs); color:var(--ink-3)">
      <span class="num">第 ${t.issue || '—'} 期 · ${t.member}${t.note ? ` · ${t.note}` : ''}</span>
      <button class="btn btn-quiet btn-sm" data-act="arm-delete" data-id="${t.id}">删除</button>
    </div>
  </article>`;
}

export async function render(ctx) {
  const overview = await ctx.loadOverview();
  const members = overview.members?.length ? overview.members : [ctx.state.member];
  if (!members.includes(ctx.state.member)) ctx.state.member = members[0];

  const data = await ctx.api.tickets({ member: ctx.state.member, issue: issueFilter });
  const { items, summary, issues } = data;

  const memberChips = h`<div class="chip-row">
    ${members.map(
      (m) => h`<button class="chip" data-act="member" data-name="${m}"
        aria-pressed="${m === ctx.state.member ? 'true' : 'false'}">${m}</button>`
    )}
  </div>`;

  const issueOptions = [{ value: 'all', label: '全部期号' }].concat(
    (issues || []).map((it) => ({ value: it.issue, label: `第 ${it.issue} 期${it.drawn ? '' : '（未开奖）'}` }))
  );

  const issueSelect = h`<select class="input input-sm" style="max-width:190px" data-change="issue">
    ${issueOptions.map(
      (o) => h`<option value="${o.value}" ${String(o.value) === String(issueFilter) ? 'selected' : ''}>${o.label}</option>`
    )}
  </select>`;

  const list = items.length
    ? h`<div>${items.map((t) => ticketRow(t))}</div>`
    : panel(
        empty(
          '还没有保存的号码',
          `「${ctx.state.member}」名下还没有记录。去选号页生成几注，点「保存」就会出现在这里。`,
          h`<a class="btn btn-primary btn-sm" href="#/pick" style="text-decoration:none">去选号</a>`
        )
      );

  const node = el(h`<div class="stack" style="gap:var(--sp-4)">
    <div class="stack-sm">
      <div class="spread">
        <span class="field-label">成员</span>
        <span class="faint" style="font-size:var(--fs-2xs)">号码按成员分别保存</span>
      </div>
      ${memberChips}
    </div>

    <details class="disclosure">
      <summary>新建 / 管理成员</summary>
      <div class="disclosure-body">
        <div class="cluster" style="gap:8px">
          <input class="input input-sm" data-ref="member-input" maxlength="16" placeholder="成员名称，如 老爸" style="flex:1; min-width:120px" />
          <button class="btn btn-ghost btn-sm" data-act="add-member">添加</button>
        </div>
        ${members.length > 1
          ? h`<div class="cluster" style="gap:8px">
              <span class="faint" style="font-size:var(--fs-xs)">删除成员会同时删除其名下号码：</span>
              ${members
                .filter((m) => m !== ctx.state.member)
                .map((m) => h`<button class="btn btn-quiet btn-sm" data-act="remove-member" data-name="${m}">${m}</button>`)}
            </div>`
          : ''}
      </div>
    </details>

    ${section(
      '号码与验票',
      h`<div class="stack" style="gap:var(--sp-3)">
        ${panel(
          h`<div class="stack-sm">
            <div class="spread">
              <span class="field-label">按期号筛选</span>
              ${issueSelect}
            </div>
            <div class="rows">
              ${row('记录数', `${summary.count} 注${summary.pending ? `（${summary.pending} 注待开奖）` : ''}`)}
              ${row('投入', `${fmtInt(summary.spent)} 元`)}
              ${row('中奖', `${fmtInt(summary.won)} 元`, { strong: true })}
              ${row('净额', h`<span style="color:${summary.net > 0 ? 'var(--good)' : summary.net < 0 ? 'var(--bad)' : 'var(--ink-2)'}">${summary.net > 0 ? '+' : summary.net < 0 ? '−' : ''}${fmtInt(Math.abs(summary.net))} 元</span>`)}
            </div>
          </div>`
        )}
        ${list}
      </div>`,
      `${items.length} 注`
    )}

    ${notice(
      '每注只对照它自己买的那个期号验票。浮动奖（一、二等奖）使用当期官方公布的单注奖金；未开奖的号码显示「待开奖」，不会被当成未中奖。'
    )}
  </div>`);

  const input = node.querySelector('[data-ref="member-input"]');

  ctx.register('member', async (data2) => {
    ctx.setMember(data2.name);
    issueFilter = 'all';
    ctx.nav('#/mine');
  });

  ctx.register('add-member', async () => {
    const name = (input?.value || '').trim();
    if (!name) return ctx.toast('请输入成员名称');
    try {
      await ctx.api.addMember(name);
      ctx.setMember(name);
      await ctx.loadOverview(true);
      issueFilter = 'all';
      ctx.toast(`已添加成员「${name}」`);
      ctx.nav('#/mine');
    } catch (err) {
      ctx.toast(err.message);
    }
  });

  ctx.register('remove-member', async (data2, target) => {
    if (target.dataset.armed !== '1') {
      target.dataset.armed = '1';
      target.textContent = `确认删除「${data2.name}」`;
      return;
    }
    await ctx.api.removeMember(data2.name);
    await ctx.loadOverview(true);
    ctx.toast('已删除');
    ctx.nav('#/mine');
  });

  ctx.register('arm-delete', async (data2, target) => {
    if (target.dataset.armed !== '1') {
      target.dataset.armed = '1';
      target.textContent = '确认删除';
      target.style.color = 'var(--bad)';
      return;
    }
    await ctx.api.deleteTicket(data2.id);
    ctx.toast('已删除');
    ctx.nav('#/mine');
  });

  ctx.register('issue', async (data2, target) => {
    issueFilter = target.value;
    ctx.nav('#/mine');
  });

  return {
    node,
    title: '我的号码',
    sub: `${ctx.state.member} · ${summary.count} 注`,
  };
}

import { h, el, pad2, fmtInt, fmtAmount, fmtPct, shortDate } from '../util.js';
import { balls, panel, section, row, badge, notice, empty } from '../ui.js';

export const title = '我的';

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
  const muted = amount ? 'var(--good)' : 'var(--ink-3)';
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
      <span class="num">第 ${t.issue || '—'} 期${t.note ? ` · ${t.note}` : ''}</span>
      <span class="cluster" style="gap:2px">
        <button class="btn btn-quiet btn-sm" data-act="copy-ticket"
          data-front="${t.front.join(',')}" data-back="${t.back.join(',')}">复制</button>
        <button class="btn btn-quiet btn-sm" data-act="arm-delete" data-id="${t.id}">删除</button>
      </span>
    </div>
  </article>`;
}

function loginPrompt() {
  return panel(
    empty(
      '登录后才能保存号码',
      '开奖、统计、规则和选号生成都不用登录；保存号码、查看中奖、导出记录需要一个账号。',
      h`<div class="cluster" style="gap:8px; justify-content:center">
        <a class="btn btn-primary btn-sm" href="#/login?next=%23%2Fmine" style="text-decoration:none">登录</a>
        <a class="btn btn-ghost btn-sm" href="#/login?mode=register&next=%23%2Fmine" style="text-decoration:none">注册</a>
      </div>`
    )
  );
}

function statsGrid(summary) {
  const cells = [
    ['记录数', `${fmtInt(summary.count)}`, '注'],
    ['投入', `${fmtInt(summary.spent)}`, '元'],
    ['中奖', `${fmtInt(summary.won)}`, '元'],
    ['净额', `${summary.net > 0 ? '+' : summary.net < 0 ? '−' : ''}${fmtInt(Math.abs(summary.net))}`, '元'],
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

function winsBlock(wins) {
  if (!wins?.length) {
    return panel(h`<p class="faint" style="font-size:var(--fs-sm)">还没有中奖记录。开奖后这里会自动更新。</p>`);
  }
  return panel(
    h`<div>
      ${wins.map(
        (w) => h`<div class="win-item">
          <span class="num faint" style="min-width:46px">${w.issue}</span>
          <span class="cluster" style="gap:3px; flex:1; min-width:0">
            ${w.front.map((n) => h`<span class="ball ball-front ball-sm">${pad2(n)}</span>`)}
            <span class="ball-plus">+</span>
            ${w.back.map((n) => h`<span class="ball ball-back ball-sm">${pad2(n)}</span>`)}
          </span>
          <span class="cluster" style="gap:4px">
            ${badge(w.name, w.level <= 2 ? 'good' : w.level <= 4 ? 'warn' : '')}
            <span class="num" style="color:var(--good); font-weight:600">+${fmtAmount(w.amount)}</span>
          </span>
        </div>`
      )}
    </div>`
  );
}

function adminBlock(users, me) {
  return panel(
    h`<div class="stack-sm">
      <p class="faint" style="font-size:var(--fs-xs)">
        本实例共 ${users.length} 个账号。删除账号会一并删掉该账号下的所有号码；至少保留一个管理员。
      </p>
      <div>
        ${users.map(
          (u) => h`<div class="admin-row" data-user="${u.id}">
            <span class="who">
              <b>${u.username}${u.isMe ? '（我）' : ''}</b>
              <span class="faint" style="font-size:var(--fs-2xs)">
                ${u.role === 'admin' ? '管理员' : '普通账号'} · ${u.tickets} 注 ·
                最近登录 ${u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleDateString('zh-CN') : '从未'}
              </span>
            </span>
            <span class="cluster" style="gap:2px">
              <button class="btn btn-quiet btn-sm" data-act="admin-reset" data-id="${u.id}" data-name="${u.username}">重置密码</button>
              ${u.isMe
                ? ''
                : h`<button class="btn btn-quiet btn-sm" data-act="admin-role" data-id="${u.id}"
                    data-role="${u.role === 'admin' ? 'user' : 'admin'}">${u.role === 'admin' ? '取消管理员' : '设为管理员'}</button>
                  <button class="btn btn-quiet btn-sm" data-act="admin-delete" data-id="${u.id}" data-name="${u.username}">删除</button>`}
            </span>
          </div>`
        )}
      </div>
      <hr class="divider" />
      <div class="stack-sm">
        <span class="field-label">直接建号（不需要对方自己注册）</span>
        <div class="cluster" style="gap:8px">
          <input class="input input-sm" data-ref="new-user" placeholder="用户名" maxlength="16" style="flex:1; min-width:110px" />
          <button class="btn btn-ghost btn-sm" data-act="admin-create">创建账号</button>
        </div>
        <span class="faint" style="font-size:var(--fs-2xs)">
          会自动生成一次性密码，对方登录后可在「账号设置」里改。
        </span>
      </div>
      <div data-ref="admin-msg"></div>
    </div>`
  );
}

export async function render(ctx) {
  const overview = await ctx.loadOverview();
  const user = ctx.state.user || overview.user;

  if (!user) {
    return {
      node: el(h`<div class="stack" style="gap:var(--sp-4)">
        ${loginPrompt()}
        ${notice('账号只用来隔离「谁的号码本」，不涉及任何支付；号码存在你自己的 NAS 上。')}
      </div>`),
      title: '我的',
      sub: '未登录',
    };
  }

  const [summaryRes, ticketsRes] = await Promise.all([
    ctx.api.mySummary(),
    ctx.api.tickets({ issue: issueFilter }),
  ]);
  const { summary, wins, issues: issueStats } = summaryRes;
  const { items, issues } = ticketsRes;

  const isAdminUser = user.role === 'admin';
  const ratio = summary.spent ? summary.won / summary.spent : 0;
  const ratioText = !summary.spent ? '—' : ratio >= 10 ? `×${fmtInt(ratio)} 倍` : fmtPct(ratio, 1);
  const adminUsers = isAdminUser ? (await ctx.api.adminUsers()).users : [];

  const issueOptions = [{ value: 'all', label: '全部期号' }].concat(
    (issues || []).map((it) => ({ value: it.issue, label: `第 ${it.issue} 期${it.drawn ? '' : '（未开奖）'}` }))
  );

  const list = items.length
    ? h`<div>${items.map((t) => ticketRow(t))}</div>`
    : panel(
        empty(
          '这一档还没有号码',
          '去选号页生成几注，点「保存」就会出现在这里。',
          h`<a class="btn btn-primary btn-sm" href="#/pick" style="text-decoration:none">去选号</a>`
        )
      );

  const node = el(h`<div class="stack" style="gap:var(--sp-4)">
    ${panel(
      h`<div class="stack-sm">
        <div class="me-hero">
          <span class="avatar">${user.username.slice(0, 1).toUpperCase()}</span>
          <span class="stack-sm" style="gap:2px; flex:1; min-width:0">
            <span class="cluster" style="gap:6px">
              <b style="font-size:var(--fs-lg)">${user.username}</b>
              ${user.role === 'admin' ? badge('管理员', 'front') : ''}
            </span>
            <span class="faint" style="font-size:var(--fs-2xs)">
              ${summary.count} 注 · ${fmtPct(summary.winRate, 1)} 中奖率 · 最佳奖级 ${summary.bestLevel ? `第 ${summary.bestLevel} 名` : '—'}
            </span>
          </span>
          <button class="btn btn-ghost btn-sm" data-act="logout">退出</button>
        </div>
        ${statsGrid(summary)}
        <div class="cluster" style="gap:6px; font-size:var(--fs-xs); color:var(--ink-3)">
          <span>待开奖 ${summary.pending} 注</span>
          <span>·</span>
          <span>已开奖 ${summary.count - summary.pending} 注</span>
          <span>·</span>
          <span>回报 ${ratioText}</span>
        </div>
      </div>`
    )}

    ${section(
      '我的号码',
      h`<div class="stack" style="gap:var(--sp-3)">
        <div class="spread">
          <span class="field-label">按期号筛选</span>
          <select class="input input-sm" style="max-width:190px" data-change="issue">
            ${issueOptions.map(
              (o) => h`<option value="${o.value}" ${String(o.value) === String(issueFilter) ? 'selected' : ''}>${o.label}</option>`
            )}
          </select>
        </div>
        ${list}
      </div>`,
      `${items.length} 注`
    )}

    ${section('中奖记录', winsBlock(wins), wins?.length ? `最近 ${wins.length} 条` : '')}

    <details class="disclosure">
      <summary>账号设置</summary>
      <div class="disclosure-body">
        <div class="stack-sm">
          <span class="field-label">修改密码</span>
          <input class="input input-sm" type="password" data-ref="old-pass" placeholder="当前密码" autocomplete="current-password" />
          <input class="input input-sm" type="password" data-ref="new-pass" placeholder="新密码（至少 6 位）" autocomplete="new-password" />
          <input class="input input-sm" type="password" data-ref="new-pass2" placeholder="再输一次新密码" autocomplete="new-password" />
          <button class="btn btn-ghost btn-sm" data-act="change-pass" style="align-self:flex-start">保存新密码</button>
        </div>
        <hr class="divider" />
        <div class="spread">
          <span class="faint" style="font-size:var(--fs-xs)">导出全部号码与中奖结果（CSV）</span>
          <a class="btn btn-ghost btn-sm" href="${ctx.api.exportUrl()}" download style="text-decoration:none">下载</a>
        </div>
        <div class="spread">
          <span class="faint" style="font-size:var(--fs-xs)">退出当前账号</span>
          <button class="btn btn-quiet btn-sm" data-act="logout">退出登录</button>
        </div>
      </div>
    </details>

    ${isAdminUser ? section('管理员 · 账号管理', adminBlock(adminUsers, user)) : ''}

    ${notice(
      '号码按账号隔离，别人登录看不到你的号码本。「待开奖」的号码不会被当成未中奖，开奖后自动按对应期号的规则版本核算。'
    )}
  </div>`);

  const adminMsg = node.querySelector('[data-ref="admin-msg"]');

  ctx.register('logout', async () => {
    await ctx.api.logout();
    ctx.setUser(null);
    await ctx.loadOverview(true);
    ctx.toast('已退出');
    ctx.nav('#/home');
  });

  ctx.register('issue', async (data, target) => {
    issueFilter = target.value;
    ctx.nav('#/mine');
  });

  ctx.register('copy-ticket', async (data) => {
    const text = `${data.front.split(',').map((n) => pad2(n)).join(' ')} + ${data.back
      .split(',')
      .map((n) => pad2(n))
      .join(' ')}`;
    try {
      await navigator.clipboard.writeText(text);
      ctx.toast('已复制号码');
    } catch {
      ctx.toast('复制失败，请手动记录');
    }
  });

  ctx.register('arm-delete', async (data, target) => {
    if (target.dataset.armed !== '1') {
      target.dataset.armed = '1';
      target.textContent = '确认删除';
      target.style.color = 'var(--bad)';
      return;
    }
    await ctx.api.deleteTicket(data.id);
    ctx.toast('已删除');
    ctx.nav('#/mine');
  });

  ctx.register('change-pass', async (data, target) => {
    const oldPass = node.querySelector('[data-ref="old-pass"]').value;
    const newPass = node.querySelector('[data-ref="new-pass"]').value;
    const again = node.querySelector('[data-ref="new-pass2"]').value;
    if (!oldPass || !newPass) return ctx.toast('请填写当前密码和新密码');
    if (newPass !== again) return ctx.toast('两次输入的新密码不一致');
    target.disabled = true;
    try {
      await ctx.api.changePassword(oldPass, newPass);
      node.querySelector('[data-ref="old-pass"]').value = '';
      node.querySelector('[data-ref="new-pass"]').value = '';
      node.querySelector('[data-ref="new-pass2"]').value = '';
      ctx.toast('密码已更新，其它设备已下线');
    } finally {
      target.disabled = false;
    }
  });

  if (isAdminUser) {
    ctx.register('admin-create', async (data, target) => {
      const input = node.querySelector('[data-ref="new-user"]');
      const username = (input?.value || '').trim();
      if (!username) return ctx.toast('请填写用户名');
      target.disabled = true;
      try {
        const res = await ctx.api.adminCreate(username, '', 'user');
        adminMsg.replaceChildren(
          el(h`<div class="notice">
            <div class="stack-sm" style="gap:6px">
              <span>「${res.user.username}」已创建，初始密码：</span>
              <span class="tmp-password">${res.password}</span>
              <span class="faint" style="font-size:var(--fs-2xs)">只显示这一次，请现在告诉对方。</span>
            </div>
          </div>`)
        );
        input.value = '';
      } finally {
        target.disabled = false;
      }
    });

    ctx.register('admin-reset', async (data, target) => {
      if (target.dataset.armed !== '1') {
        target.dataset.armed = '1';
        target.textContent = '确认重置';
        return;
      }
      const res = await ctx.api.adminReset(data.id, '');
      adminMsg.replaceChildren(
        el(h`<div class="notice">
          <div class="stack-sm" style="gap:6px">
            <span>「${data.name}」的新密码：</span>
            <span class="tmp-password">${res.password}</span>
            <span class="faint" style="font-size:var(--fs-2xs)">只显示这一次，请现在告诉对方。</span>
          </div>
        </div>`)
      );
      target.dataset.armed = '0';
      target.textContent = '重置密码';
    });

    ctx.register('admin-role', async (data) => {
      await ctx.api.adminRole(data.id, data.role);
      ctx.toast(data.role === 'admin' ? '已设为管理员' : '已取消管理员');
      ctx.nav('#/mine');
    });

    ctx.register('admin-delete', async (data, target) => {
      if (target.dataset.armed !== '1') {
        target.dataset.armed = '1';
        target.textContent = '确认删除';
        target.style.color = 'var(--bad)';
        return;
      }
      await ctx.api.adminDelete(data.id);
      ctx.toast('账号及号码已删除');
      ctx.nav('#/mine');
    });
  }

  return {
    node,
    title: '我的',
    sub: `${user.username} · ${summary.count} 注 · 净额 ${summary.net > 0 ? '+' : summary.net < 0 ? '−' : ''}${fmtInt(Math.abs(summary.net))} 元`,
  };
}
